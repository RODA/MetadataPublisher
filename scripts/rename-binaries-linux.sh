#!/usr/bin/env bash
# Prepares the Linux build output for release.

set -euo pipefail

# electron-builder names the Linux artifacts directly (linux.artifactName), because
# the update metadata records the name of the file it built: renaming afterwards would
# leave latest-linux.yml pointing at a file that no longer exists.

# Clean up auxiliary files we don't want to distribute, keeping the update channel.
echo "Cleaning up auxiliary files in build/output (keeping update metadata)..."
for f in build/output/*; do
    if [ -f "$f" ]; then
        case "$f" in
            *-linux.yml|*.AppImage.blockmap)
                : # part of the update channel
                ;;
            *.yml|*.yaml|*.blockmap)
                echo "Removing $(basename "$f")"
                rm -f "$f"
                ;;
        esac
    fi
done

# Ensure AppImage files are executable
echo "Marking .AppImage files executable in build/output..."
count=0
while IFS= read -r -d '' f; do
    chmod +x "$f" || true
    echo "Made executable: $(basename "$f")"
    count=$((count+1))
done < <(find build/output -maxdepth 1 -type f -name "*.AppImage" -print0)

if [ "$count" -eq 0 ]; then
    echo "No .AppImage files found to make executable."
fi
