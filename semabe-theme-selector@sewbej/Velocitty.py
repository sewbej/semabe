#!/usr/bin/env python3
"""Apply the selected Semabe color to Velocitty and qt5ct.

Usage: python3 Velocitty.py <color>
"""
import os
import subprocess
import sys

SCHEMA = "org.x.velocitty"
KEY = "palette"

PALETTES = {
    "Azure": "Semabe-Azure",
    "Cinnamon": "Semabe-Cinnamon",
    "Crimson": "Semabe-Crimson",
    "Falcon": "Semabe-Falcon",
    "Grey": "Semabe-Grey",
    "Mint": "Semabe-Mint",
    "Nordic": "Semabe-Nordic",
    "Steel": "Semabe-Steel",
    "Violet": "Semabe-Violet",
}

QT5CT_CONF = os.path.expanduser("~/.config/qt5ct/qt5ct.conf")
QT5CT_MARKER = ".config/qt5ct/colors"


def log(message):
    print(f"Velocitty.py: {message}", file=sys.stderr)


def set_velocitty_palette(color):
    try:
        subprocess.run(["gsettings", "set", SCHEMA, KEY, PALETTES[color]], check=True)
    except (OSError, subprocess.CalledProcessError) as error:
        # e.g. Velocitty is not installed, so the schema does not exist
        log(f"gsettings failed: {error}")
        return False
    return True


def update_qt5ct_conf(color):
    new_line = f"color_scheme_path=~/.config/qt5ct/colors/{color.lower()}.conf"

    with open(QT5CT_CONF, encoding="utf-8", errors="surrogateescape", newline="") as conf:
        lines = conf.readlines()

    updated = []
    for line in lines:
        if QT5CT_MARKER in line:
            ending = line[len(line.rstrip("\r\n")):]
            line = new_line + ending
        updated.append(line)

    if updated != lines:
        with open(QT5CT_CONF, "w", encoding="utf-8", errors="surrogateescape", newline="") as conf:
            conf.writelines(updated)


def apply_qt5ct(color):
    if not os.path.isfile(QT5CT_CONF):
        return True  # qt5ct is not configured: skip

    try:
        update_qt5ct_conf(color)
    except OSError as error:
        log(f"qt5ct update failed: {error}")
        return False
    return True


def main():
    if len(sys.argv) != 2:
        print("Usage: Velocitty.py <color>", file=sys.stderr)
        return 2

    color = sys.argv[1]
    if color not in PALETTES:
        log(f"unknown color '{color}'")
        return 1

    # Both actions are independent: a failure of one does not stop the other.
    results = [set_velocitty_palette(color), apply_qt5ct(color)]
    return 0 if all(results) else 1


if __name__ == "__main__":
    sys.exit(main())
