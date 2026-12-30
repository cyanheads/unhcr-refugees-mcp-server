# /// script
# requires-python = ">=3.12"
# dependencies = ["pyreadr==0.5.9", "pandas==3.1.2"]
# ///
"""Rebuild the UNHCR flow snapshot with uv run scripts/generate-displacement-flows.py refugees_2026.6.1.tar.gz.

Use the source tarball from https://cran.r-project.org/src/contrib/ or its
Archive/refugees/ directory. Check NEWS.md for the release period before
changing the checksum and final month. Data © UNHCR, CC BY 4.0.
"""

from email.parser import BytesParser
import gzip
import hashlib
from io import BytesIO
import json
from pathlib import Path
import sys
import tarfile
from tempfile import TemporaryDirectory

import pandas as pd
import pyreadr

ROOT = Path(__file__).resolve().parents[1]
SHA256 = "a989d1a8bcaa9b7fea74d6cb025ae9b450515ae3ca48c186f991fa523581e0d1"
END_MONTH = 6
KEY = ["year", "coo_iso", "coa_iso"]
COUNTS = ["refugees", "asylum_seekers", "refugee_like", "oip"]


def main(source: Path) -> None:
    raw = source.read_bytes()
    if hashlib.sha256(raw).hexdigest() != SHA256:
        raise ValueError("Unexpected CRAN source checksum")
    with tarfile.open(fileobj=BytesIO(raw)) as package, TemporaryDirectory() as tmp:
        info = BytesParser().parsebytes(package.extractfile("refugees/DESCRIPTION").read())
        rda = Path(tmp) / "flows.rda"
        rda.write_bytes(package.extractfile("refugees/data/flows.rda").read())
        flows = pyreadr.read_r(str(rda))["flows"]

    # The Rd manual lists returned_refugees instead of the actual refugee_like.
    identity = ["year", "coo_name", "coo", "coo_iso", "coa_name", "coa", "coa_iso"]
    if list(flows.columns) != identity + COUNTS or flows[identity].isna().any().any():
        raise ValueError("Unexpected columns or missing flow identity")
    # Match /countries/ ISO keys for Stateless and Unknown/other. Leave the
    # original UNHCR codes (coo and coa) intact for citation and joins.
    for column in ["coo_iso", "coa_iso"]:
        flows[column] = flows[column].replace({"STA": "XXA", "UKN": "UNK"})
    if flows.duplicated(KEY).any():
        raise ValueError("Duplicate year/origin/asylum after ISO normalization")
    for column in ["year", *COUNTS]:
        flows[column] = flows[column].astype("Int64")
    if (flows[COUNTS] < 0).any().any():
        raise ValueError("Negative flow")

    release = {
        "version": info["Version"],
        "published": info["Date/Publication"].split()[0],
        "firstYear": int(flows.year.min()),
        "latestYear": int(flows.year.max()),
        "endMonth": END_MONTH,
        "rowCount": len(flows),
    }
    if set(flows.year) != set(range(release["firstYear"], release["latestYear"] + 1)):
        raise ValueError("Missing year in flow coverage")
    data = ROOT / "data"
    data.mkdir(exist_ok=True)
    payload = flows.sort_values(KEY).to_json(orient="values").encode()
    (data / "displacement-flows.json.gz").write_bytes(gzip.compress(payload, compresslevel=9, mtime=0))
    metadata = ROOT / "src/services/unhcr/displacement-release.json"
    metadata.write_text(json.dumps(release, indent=2) + "\n")


if __name__ == "__main__":
    main(Path(sys.argv[1]))
