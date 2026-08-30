# Prepares the Windows build output for release.

# electron-builder names the Windows artifacts directly (nsis.artifactName and
# portable.artifactName), because latest.yml records the name of the file it built:
# renaming afterwards would leave the updater pointing at a file that no longer exists.

# Remove auxiliary artifacts we don't want to ship, keeping the update channel:
# latest.yml and the installer blockmap are what the updater reads.
$artifactDir = "build/output"
$patterns = @("*.yml", "*.yaml", "*.blockmap")

foreach ($pattern in $patterns) {
    $files = Get-ChildItem -Path $artifactDir -Filter $pattern -File -ErrorAction SilentlyContinue
    foreach ($f in $files) {
        if ($f.Name -like "latest*.yml" -or $f.Name -like "*setup*.exe.blockmap") {
            Write-Host "Keeping: $($f.Name)"
            continue
        }
        try {
            Remove-Item -Path $f.FullName -Force -ErrorAction Stop
            Write-Host "Removed: $($f.Name)"
        } catch {
            Write-Warning "Could not remove: $($f.Name) - $($_.Exception.Message)"
        }
    }
}
