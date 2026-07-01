#!/bin/bash

# Exit immediately if a command exits with a non-zero status
set -e

# Check if zip is installed
if ! command -v zip &> /dev/null; then
    echo "❌ Check: 'zip' utility is not installed."
    echo "Please install it first (e.g., run 'sudo apt install zip' on Debian/Ubuntu/ChromeOS)."
    exit 1
fi

OUTPUT_DIR="dist"
ZIP_NAME="chromeos-webdav-drive.zip"

echo "🧹 Cleaning previous builds..."
rm -rf "$OUTPUT_DIR" "$ZIP_NAME"
mkdir -p "$OUTPUT_DIR"

echo "📦 Staging production assets from src/..."
# Verifies critical manifest exists before attempting copy
if [ ! -f "src/manifest.json" ]; then
    echo "❌ Error: src/manifest.json not found!"
    exit 1
fi

# Copy the core extension assets from the source directory
cp src/manifest.json "$OUTPUT_DIR/"
cp src/service_worker.js "$OUTPUT_DIR/"

# Copy the UI directory if it exists
if [ -d "src/ui" ]; then
    cp -r src/ui "$OUTPUT_DIR/"
fi

# Copy the images directory if it exists
if [ -d "src/img" ]; then
    cp -r src/img "$OUTPUT_DIR/"
fi

echo "🤐 Compressing production package..."
# Move into the staging directory to ensure the zip root is clean
cd "$OUTPUT_DIR"
zip -r "../$ZIP_NAME" ./* > /dev/null
cd ..

echo "✅ Production package created successfully: $ZIP_NAME"