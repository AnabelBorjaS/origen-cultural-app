# Explorer / Cultural Agent verification — controlled beta

## Experience

| Area | Cultural Explorer | Cultural Agent |
| --- | --- | --- |
| Profile introduction | Interests, learning and experiences sought | Cultural practice, knowledge and traditions shared |
| Categories | Cultural interests | Categories of cultural activity |
| Professional offering | No professional services fields | Optional headline, services and description |
| Publishing preview | Discover/recommend an Agent; personal Explorer experience | Cultural activity and knowledge |
| Verification | No official representative claim | Self-declared activity; not automatically verified |

Registration and Edit profile now share role-specific guidance in ES/EN. Location
copy no longer describes every account as an Agent. Other Explorer profiles are
private in the current database policy; public discovery is for Agents and
clearly labelled editorial references. No private messaging system is enabled.

## Database review and correction

Reviewed live Staging policies, grants and privileged-field triggers. RLS is on
profiles, cultural_profiles, follows, favorites, moderation_reports,
cultural_posts, post_comments, post_likes and post_saves. Owner checks scope
profile edits and social writes. A protected trigger rejects self-changes to
profile role/id and Agent verification fields. Moderator review requires the
server admin role, not a client badge.

Found an insert gap: an Explorer could satisfy the old cultural_profiles owner
policy. Added RESTRICTIVE insert/update policies requiring the persisted creator
role for Agent profile management. Insert also rejects fabricated verification,
reference attribution and follower counts. Read back both active policies after
applying the migration to Staging. No existing profile rows changed.

Following and saving a published Agent profile have per-user insert/read/delete
policies. Comment and reaction policies exist for published posts. New public
posting remains paused by the cultural_posts INSERT policy (false), so a complete
public conversation cannot yet be accepted as a working launch flow. Neither
role's publishing gate was opened by this change.

## Evidence and limits

- Local check:release passed.
- Browser QA checks both roles' ES/EN edit prompts, professional-field separation
  and existing role-specific publishing previews.
- Live database inspection confirms the new restrictive policies are installed.
- Supabase security advisor completed before/after: existing leaked-password
  protection warning remains; no new warning was returned.
- tests/cultural-role-boundary.sql prepares a rollback-only synthetic database
  test. It DID NOT EXECUTE: the connector confirmation expired. Do not treat it
  as a passing integration test. No synthetic identities were retained.
- Cross-account Auth/API testing, report handling and an actual two-person
  conversation remain release checks. Structural RLS review and UI mocks are
  not an end-to-end security certification.
