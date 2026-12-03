"""Rules for names that become folders and files: scene, speaker (sample id), output.

Latin letters, digits, ``_`` and ``-`` (and ``.`` in file names), plus Khmer letters, vowel
signs, coeng and Khmer digits. No spaces, no Khmer punctuation (។ ៕ ៖ ៗ …), and no invisible
characters such as the zero-width space that often hides in copied Khmer text.

Names are normalized to Unicode NFC first, so the same name typed with a different order of
combining marks is still the same folder. The frontend has the same rules in
``frontend/src/lib/names.ts``.
"""

from __future__ import annotations

import re
import unicodedata

# ក–៓ (consonants, independent vowels, vowel signs, signs, coeng, bathamasat), ៝, ០–៩
KHMER = "ក-៓៝០-៩"
NAME_RE = re.compile(rf"^[A-Za-z0-9_{KHMER}-]+$")
OUTPUT_RE = re.compile(rf"^[A-Za-z0-9_.{KHMER}-]+$")
INVISIBLE_RE = re.compile("[­​-‍⁠﻿]")
MAX_NAME_CHARS = 64
MAX_OUTPUT_CHARS = 128
MAX_OUTPUT_BYTES = 240  # file systems allow 255 bytes per name; Khmer takes 3 bytes a character


def nfc(s: str) -> str:
    return unicodedata.normalize("NFC", s)


def has_invisible(s: str) -> bool:
    return INVISIBLE_RE.search(s) is not None


def is_valid_name(s: str) -> bool:
    return len(s) <= MAX_NAME_CHARS and NAME_RE.fullmatch(s) is not None
