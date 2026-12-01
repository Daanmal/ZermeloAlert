#!/bin/bash
# Double-click this file to install and start Zermelo Alert.
cd "$(dirname "$0")" || exit 1

pause() {
  printf "Press Enter to close this window. "
  read -r _
}

if ! command -v node >/dev/null 2>&1; then
  echo ""
  echo "Zermelo Alert needs Node.js, a free program, before it can run."
  echo ""
  echo "1. The Node.js download page will open in your browser."
  echo "2. Download the LTS macOS Installer and open it."
  echo "3. Click Continue through the installer, then open this file again."
  echo ""
  open "https://nodejs.org/en/download" >/dev/null 2>&1
  echo "If the page did not open, go to https://nodejs.org/en/download"
  echo ""
  pause
  exit 1
fi

if ! node -e 'var v = process.versions.node.split(".").map(Number); process.exit(v[0] > 20 || (v[0] === 20 && v[1] >= 11) ? 0 : 2)' 2>/dev/null; then
  echo ""
  echo "Zermelo Alert needs Node.js 20.11 or newer."
  echo "This computer has an older version, or Node.js is not working."
  echo ""
  echo "1. The Node.js download page will open in your browser."
  echo "2. Download the LTS macOS Installer and open it."
  echo "3. Click Continue through the installer, then open this file again."
  echo ""
  open "https://nodejs.org/en/download" >/dev/null 2>&1
  echo "If the page did not open, go to https://nodejs.org/en/download"
  echo ""
  pause
  exit 1
fi

node installer/install.mjs
status=$?
if [ "$status" -eq 2 ]; then
  echo ""
  echo "Zermelo Alert stopped. Read the message above, then run the installer again."
  echo "Help: open README.md and read the Troubleshooting section."
  echo ""
  pause
elif [ "$status" -ne 0 ] && [ "$status" -ne 130 ] && [ "$status" -ne 143 ]; then
  echo ""
  echo "The installation did not finish. Read the message above and try again."
  echo "Help: open README.md and read the Troubleshooting section."
  echo ""
  pause
fi
exit "$status"
