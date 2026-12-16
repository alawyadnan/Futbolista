#!/bin/bash
# Use only with an archive from staging.mjs, never with a store build.
set -eu
number="${1:?build number required}"
[[ "$number" =~ ^[1-9][0-9]*$ ]]
# Keep file-provider Finder metadata out of the signed product.
scratch=$(mktemp -d /private/tmp/futbolista-internal.XXXXXXXX)
archive="$scratch/Staging$number.xcarchive"
ditto --norsrc --noextattr --noqtn "$PWD/.firebase/Staging$number.xcarchive" "$archive"
source="$PWD/.firebase/staging-$number/native/ios/App/App"
app="$archive/Products/Applications/App.app"
options="$PWD/.firebase/Internal$number.plist"
value() { /usr/bin/plutil -extract "$2" raw -o - "$1"; }
[[ "$(value "$options" testFlightInternalTestingOnly)" == true ]]
[[ "$(value "$options" destination)" == upload ]]
[[ "$(value "$options" teamID)" == PWC93S9KK8 ]]
[[ "$(value "$options" manageAppVersionAndBuildNumber)" == false ]]
[[ "$(value "$app/Info.plist" CFBundleIdentifier)" == live.ftbll.futbolista ]]
[[ "$(value "$app/Info.plist" CFBundleVersion)" == "$number" ]]
[[ "$(value "$app/Info.plist" CFBundleDisplayName)" == 'Futbolista QA' ]]
[[ ! -e "$app/GoogleService-Info.plist" ]]
cmp "$source/capacitor.config.json" "$app/capacitor.config.json"
diff -qr "$source/public" "$app/public"
grep -q 'staging.localhost' "$app/capacitor.config.json"
grep -q 'futbolista-staging-pwc93' "$app/public/app.bundle.js"
grep -q 'stage-mark' "$app/public/index.html"
if grep -rEq --include='*.js' 'el-futbolistas|admin@ftbll\.live' "$app/public"; then exit 1; fi
codesign --verify --deep --strict "$app"
echo "Internal only: $(value "$app/Info.plist" CFBundleShortVersionString) ($number)"
exec xcodebuild -exportArchive -archivePath "$archive" -exportOptionsPlist "$options" -exportPath "$PWD/.firebase/upload-$number" -allowProvisioningUpdates
