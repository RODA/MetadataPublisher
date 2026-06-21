# Renames and validates Windows installers after packaging and code signing.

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

# Stage win-unpacked under the public archive name. Copying is deliberate: Windows
# can retain short-lived handles after the packaged smoke, which prevents renaming
# the directory even though its files remain readable.
$sourceUnpackedDir = "build/output/win-unpacked"
$finalDirName = "${nameForFile}_${version}_intel"
$finalDirPath = Join-Path -Path "build/output" -ChildPath $finalDirName

if (-not (Test-Path -LiteralPath $sourceUnpackedDir)) {
    Write-Error "Unpacked directory not found: $sourceUnpackedDir"
    exit 1
}

try {
    if (Test-Path -LiteralPath $finalDirPath) {
        Remove-Item -LiteralPath $finalDirPath -Recurse -Force -ErrorAction Stop
    }
    Copy-Item -LiteralPath $sourceUnpackedDir -Destination $finalDirPath -Recurse -Force -ErrorAction Stop
    Write-Host "Staged unpacked directory as: $finalDirName"
} catch {
    Write-Error "Failed to stage unpacked directory: $($_.Exception.Message)"
    exit 1
}

# Hide all staged files except the executable, resources, and licenses.
if (Test-Path -LiteralPath $finalDirPath) {
    # Items to keep visible
    $exeName = "${name}.exe"
    $keep = @(
        $exeName,
        "resources",
        "LICENSES.chromium.html",
        "LICENSE.electron.txt"
    )

    function Set-Hidden {
        param(
            [Parameter(Mandatory = $true)]
            [string] $Path
        )

        try {
            $item = Get-Item -LiteralPath $Path -Force -ErrorAction Stop
            $attrs = $item.Attributes
            $newAttrs = $attrs -bor [IO.FileAttributes]::Hidden
            if ($attrs -ne $newAttrs) {
                [System.IO.File]::SetAttributes($item.FullName, $newAttrs)
            }
            Write-Host "Hidden: $Path"
        } catch {
            Write-Warning "Failed to hide: $Path - $($_.Exception.Message)"
        }
    }

    # Hide everything in the staged directory except the allowed items.
    $children = Get-ChildItem -LiteralPath $finalDirPath -Force -ErrorAction SilentlyContinue
    foreach ($child in $children) {
        if ($keep -notcontains $child.Name) {
            Set-Hidden -Path $child.FullName
        }
    }

    # Additionally hide resources/assets and resources/page if present
    $resourcesDir = Join-Path -Path $finalDirPath -ChildPath "resources"
    foreach ($sub in @("assets", "page")) {
        $subPath = Join-Path -Path $resourcesDir -ChildPath $sub
        if (Test-Path -LiteralPath $subPath) {
            Set-Hidden -Path $subPath
        }
    }
} else {
    Write-Error "Staged directory not found: $finalDirPath"
    exit 1
}

# Zip the staged directory as NAME_VERSION.zip in build/output.
if (Test-Path -LiteralPath $finalDirPath) {
    $zipPath = Join-Path -Path "build/output" -ChildPath ("{0}.zip" -f $finalDirName)
    try {
        if (Test-Path -LiteralPath $zipPath) {
            Remove-Item -LiteralPath $zipPath -Force -ErrorAction Stop
            Write-Host "Removed existing archive: $zipPath"
        }

        # Compress-Archive omits hidden files. Use the .NET API so the Electron
        # runtime stays complete and include the named staging directory as root.
        Add-Type -AssemblyName System.IO.Compression.FileSystem
        [System.IO.Compression.ZipFile]::CreateFromDirectory(
            $finalDirPath,
            $zipPath,
            [System.IO.Compression.CompressionLevel]::Optimal,
            $true
        )
        Write-Host "Created archive: $zipPath"
    } catch {
        Write-Error "Failed to create zip archive: $($_.Exception.Message)"
        exit 1
    }
} else {
    Write-Error "Final directory not found for zipping: $finalDirPath"
    exit 1
}
