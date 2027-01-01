#!/usr/bin/env bash
# Shared environment for the Android (Gradle) builds.
#
#   source scripts/android-env.sh
#
# JDK 21 is required by the Capacitor 7 plugin modules, the Android SDK is the
# one under C:/Users/farou/pulse-tooling/sdk.
export TOOLING="C:/Users/farou/pulse-tooling"
export JAVA_HOME="$TOOLING/jdk21"
export ANDROID_HOME="$TOOLING/sdk"
export ANDROID_SDK_ROOT="$TOOLING/sdk"
export PATH="$JAVA_HOME/bin:$ANDROID_HOME/platform-tools:$PATH"
