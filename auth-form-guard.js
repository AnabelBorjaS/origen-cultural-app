/* Fail closed before the SPA loads: credentials must never use native GET. */
(() => {
  'use strict';
  const protectedForms = new Set([
    'login-form', 'recover-form', 'reset-password-form',
    'change-password-form', 'reg-basic'
  ]);
  document.addEventListener('submit', event => {
    const form = event.target;
    if (form?.tagName === 'FORM' &&
        (protectedForms.has(form.id) || form.querySelector('input[type="password"]'))) {
      // Keep propagation intact so the SPA's normal submit handler still runs.
      event.preventDefault();
    }
  }, true);

  // Remove legacy credential query strings before other scripts/resources load.
  // Preserve Supabase's callback fragment exactly; never inspect or log its tokens.
  try {
    const url = new URL(window.location.href);
    const credentialNames = /^(password|passwordconfirm|confirm_password|confirmPassword|currentPassword|current_password|newPassword|new_password)$/i;
    const exposed = [...url.searchParams.keys()].some(key => credentialNames.test(key));
    if (exposed) {
      for (const key of [...url.searchParams.keys()]) {
        if (credentialNames.test(key) || /^(email|username)$/i.test(key)) {
          url.searchParams.delete(key);
        }
      }
      window.history.replaceState(window.history.state, '', url.pathname + url.search + url.hash);
    }
  } catch (_) {
    // Submit protection remains installed even if URL cleanup is unavailable.
  }
})();
