import { chromium } from '@playwright/test';
import fs from 'node:fs';
import assert from 'node:assert/strict';
const browser = await chromium.launch({headless:true});
try {
 const page=await browser.newPage();
 let requests=0;
 await page.route('https://guard-qa.test/**', async route=>{
  requests++;
  if(route.request().isNavigationRequest()) await route.fulfill({contentType:'text/html',body:'<!doctype html><title>QA</title><form id="login-form" method="post"><input type="password" name="password" value="synthetic-only"><button>Submit</button></form>'});
  else await route.fulfill({status:204,body:''});
 });
 await page.goto('https://guard-qa.test/?password=synthetic-only&email=qa%40example.test&lang=es#access_token=synthetic&type=recovery');
 await page.addScriptTag({content:fs.readFileSync('auth-form-guard.js','utf8')});
 assert.equal(page.url(),'https://guard-qa.test/?lang=es#access_token=synthetic&type=recovery');
 const before=requests;
 const result=await page.evaluate(()=>{
  let handled=0, cancelled=false;
  const form=document.querySelector('form');
  form.addEventListener('submit',e=>{handled++;cancelled=e.defaultPrevented;});
  form.requestSubmit();
  return {handled,cancelled};
 });
 assert.deepEqual(result,{handled:1,cancelled:true});
 await page.waitForTimeout(100);
 assert.equal(requests,before);
 assert.equal(new URL(page.url()).search,'?lang=es');
 console.log('Chromium: legacy URL scrubbed; recovery fragment preserved; unbound submit made zero requests; normal handler still ran.');
} finally {await browser.close();}
