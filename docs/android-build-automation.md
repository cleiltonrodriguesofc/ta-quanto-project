# On-demand Android APK

The Android preview workflow does not run on PRs or ordinary commits to development/main. Only maintainers should create branches matching `build/android-preview-*`. Start from a tested development commit and create or change `.github/android-build-request.json` on that branch (for example, a JSON object with version and request date). This triggers a mobile validation job and the signed EAS preview build using the existing remote keystore. Store the Expo credential only as the repository Actions secret EXPO_TOKEN. Never commit it. Restrict write access to trusted maintainers.

After a successful build, the Actions summary and metadata artifact have the direct Expo APK URL, semantic version, SHA-256, commit and date. Use the already existing APK download template in backend/app/core/web/apk_download.html to propose the approved URL and version together in a PR to development. Until that PR is merged, public download links remain the previous approved version. Test updates on a device first. Native builds are subject to EAS quotas. The workflow does not publish or submit to stores automatically.

For future versions bump expo.version in mobile/app.json before starting a build. EAS manages the remote Android versionCode.
