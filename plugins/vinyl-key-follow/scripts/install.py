#!/usr/bin/env python3
"""Install the generated Vinyl Key Follow devices in an Ableton User Library."""

import argparse
from pathlib import Path
import shutil

PLUGIN = Path(__file__).resolve().parents[1]
FILES = (
    "Vinyl Key Detector.amxd",
    "Vinyl Key Transpose.amxd",
    "vinyl-key-analysis.js",
    "vinyl-key-transpose.js",
)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--user-library", type=Path, default=Path.home() / "Music/Ableton/User Library")
    args = parser.parse_args()
    library = args.user_library.expanduser()
    if not library.is_dir():
        raise SystemExit(f"User Library does not exist: {library}")
    sources = [PLUGIN / "devices" / name for name in FILES]
    if not all(source.is_file() for source in sources):
        raise SystemExit("Generated device files are missing. Run scripts/build.py first.")
    destination = library / "Presets" / "Vinyl Key Follow"
    destination.mkdir(parents=True, exist_ok=True)
    for source in sources:
        shutil.copy2(source, destination / source.name)
    print(f"Installed {len(sources)} files into {destination}")


if __name__ == "__main__":
    main()
