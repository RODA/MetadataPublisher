# Renames Windows executables and removes auxiliary update metadata.

# Get name and version from package.json
$packageJson = Get-Content "./package.json" -Raw | ConvertFrom-Json
$version = $packageJson.version
$name = if ($packageJson.build -and $packageJson.build.productName) { $packageJson.build.productName } else { $packageJson.name }

# Normalize name used in filenames (avoid spaces in file names we create)
$nameForFile = ($name -replace "\s+", "_")

# Define original and new file names
$installerOriginalFile = "build/output/${name} Setup $version.exe"
$installerNewName = "${nameForFile}_setup_${version}_intel.exe"

$portableOriginalFile = "build/output/${name} $version.exe"
$portableNewName = "${nameForFile}_${version}_intel.exe"

function Rename-ArtifactFile {
    param(
        [Parameter(Mandatory = $true)]
        [string] $OriginalPath,
        [Parameter(Mandatory = $true)]
        [string] $NewName
    )

    if (Test-Path -LiteralPath $OriginalPath) {
        Rename-Item -LiteralPath $OriginalPath -NewName $NewName
        Write-Host "Renamed to $NewName"
    } else {
        Write-Error "Original file not found: $OriginalPath"
        exit 1
    }
}

Rename-ArtifactFile -OriginalPath $installerOriginalFile -NewName $installerNewName
Rename-ArtifactFile -OriginalPath $portableOriginalFile -NewName $portableNewName

# Also remove update metadata artifacts we don't want to ship alongside the installer
$artifactDir = "build/output"
$patterns = @("*.yml", "*.yaml", "*.blockmap")

foreach ($pattern in $patterns) {
    $files = Get-ChildItem -Path $artifactDir -Filter $pattern -File -ErrorAction SilentlyContinue
    foreach ($f in $files) {
        try {
            Remove-Item -Path $f.FullName -Force -ErrorAction Stop
            Write-Host "Removed: $($f.Name)"
        } catch {
            Write-Warning "Could not remove: $($f.Name) - $($_.Exception.Message)"
        }
    }
}
