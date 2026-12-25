# 1 January 2027 release gate

No production operation is authorized by this review. Keep the existing Apple record, Saudi availability and unlisted distribution. Internal archives are never promoted.

1. Before approval, test the new internal build on an iPhone. Check both roles, historical player links, Hide/Unhide, a new team with assists and a correction. Confirm the staging label.
2. After explicit approval, retain a private copy of the active production rules, current site revision and admin JSON export. The in-app export covers players and logs only. Do not reset, reseed or backfill. Missing hidden means visible. Missing assistIds means unrecorded. Older clients ignore both fields and may still offer hidden players. Use the updated admin client for entry and corrections.
3. Compare the live rules with the reviewed baseline before deploying. Stop if unrelated changes exist. Deploy only the root firestore.rules to el-futbolistas after approval, never the generated staging rules. Confirm public reads and role boundaries without writing production test data.
4. For the approved release, run native build and cap copy ios in the main checkout, then node native/scripts/verify-production.mjs and node native/scripts/check.mjs. Archive App Release with Production2027.xcconfig and an unused build number higher than all TestFlight uploads. Verify the archive project, push plist and bundle ID. Preserve automatic signing. Require approval for distribution and website deployment, with manual release.
5. If validation fails, pause rollout, revert the site and rules to the captured versions if necessary, and prepare a corrective binary. Retain all documents and new fields. Do not restore over newer games or votes.
