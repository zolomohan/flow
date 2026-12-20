#!/bin/sh
# Builds flow for the Apple Watch (FlowWatch, with its control) and puts it
# in the app under Watch/, where the iPhone installs it on the paired Watch.
#
# Not an ordinary target dependency: `tauri ios build` runs xcodebuild with
# `-sdk iphoneos`, which forces every target in the build, the Watch's too,
# onto the iOS SDK. So the Watch app is built here in its own xcodebuild,
# for watchOS, and copied in before Xcode signs flow.app.
set -eu

case "${PLATFORM_NAME}" in
  iphonesimulator) WATCH_SDK=watchsimulator ;;
  *) WATCH_SDK=watchos ;;
esac

WATCH_ROOT="${OBJROOT}/FlowWatchBuild"
WATCH_PRODUCTS="${WATCH_ROOT}/Products/${CONFIGURATION}-${WATCH_SDK}"

# A clean environment: the outer build's settings (SDKROOT, ARCHS, …) would
# otherwise leak into the Watch build.
env -i HOME="${HOME}" PATH="/usr/bin:/bin:/usr/sbin:/sbin" \
  DEVELOPER_DIR="${DEVELOPER_DIR}" \
  /usr/bin/xcrun xcodebuild \
    -project "${PROJECT_FILE_PATH}" \
    -target FlowWatch \
    -sdk "${WATCH_SDK}" \
    -configuration "${CONFIGURATION}" \
    -allowProvisioningUpdates -allowProvisioningDeviceRegistration \
    SYMROOT="${WATCH_ROOT}/Products" \
    OBJROOT="${WATCH_ROOT}/Intermediates" \
    build

DEST="${TARGET_BUILD_DIR}/${CONTENTS_FOLDER_PATH}/Watch"
rm -rf "${DEST}"
mkdir -p "${DEST}"
/usr/bin/ditto "${WATCH_PRODUCTS}/FlowWatch.app" "${DEST}/FlowWatch.app"
