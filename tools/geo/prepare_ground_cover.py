"""Derive campus ground colours from locally acquired WorldCover and Sentinel-2 crops."""

import argparse
import json
from math import cos, radians, sin, sqrt
from pathlib import Path

import numpy as np
import rasterio
from rasterio.warp import transform

ROOT = Path(__file__).resolve().parents[2]
SOURCES = ROOT / "local/reference/campus-geo-survey"
OUTPUT = ROOT / "data/curation/ground-cover.json"
BOUNDS = [-1024, -1056, 1248, 896]
STEP = 16
SEASONS = ("winter", "spring", "summer", "autumn")


def wgs84_grid(origin):
    west, south, east, north = BOUNDS
    x, y = np.meshgrid(np.arange(west + STEP / 2, east, STEP),
                       np.arange(north - STEP / 2, south, -STEP))
    # At this extent (< 1.3 km), the first-order inverse ENU projection differs
    # from the ellipsoidal inverse by less than a metre.
    latitude = radians(origin[1])
    eccentricity = .0066943799901413165
    prime_vertical = 6378137 / sqrt(1 - eccentricity * sin(latitude) ** 2)
    meridian = prime_vertical * (1 - eccentricity) / (1 - eccentricity * sin(latitude) ** 2)
    return origin[0] + np.degrees(x / (prime_vertical * cos(latitude))), origin[1] + np.degrees(y / meridian)


def sample(path, lon, lat):
    with rasterio.open(path) as raster:
        x, y = transform("EPSG:4326", raster.crs, lon.ravel(), lat.ravel())
        values = [cell[0] for cell in raster.sample(zip(x, y), masked=True)]
        return np.array([float(value) if not np.ma.is_masked(value) else np.nan for value in values]).reshape(lon.shape)


def vegetation_index(directory, lon, lat):
    red, nir, quality = (sample(directory / f"{band}-campus.tif", lon, lat) for band in ("B04", "B08", "SCL"))
    # Earth Search's harmonized reflectance has the same scale and zero offset in
    # both bands. Reject missing data, shadows, water and clouds using SCL.
    valid = np.isin(quality, (4, 5)) & (red > 0) & (nir > 0)
    return np.divide(nir - red, nir + red, out=np.full(lon.shape, np.nan), where=valid)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--sources", type=Path, default=SOURCES)
    parser.add_argument("--output", type=Path, default=OUTPUT)
    args = parser.parse_args()
    origin = json.loads((ROOT / "data/curation/campus-config.json").read_text(encoding="utf-8"))["origin"]
    lon, lat = wgs84_grid(origin)
    land = sample(args.sources / "worldcover/WorldCover-2021-campus.tif", lon, lat)
    winter, spring, summer, autumn = (vegetation_index(args.sources / "sentinel2" / season, lon, lat) for season in SEASONS)
    shoulder = np.fmax.reduce([winter, spring, autumn])
    woody = ((land == 10) & (~np.isfinite(summer) | (summer >= .39))) | ((summer >= .67) & (shoulder >= .51))
    low = np.isin(land, (20, 30, 40, 90)) | (summer >= .40)
    cover = np.full(lon.shape, ".")
    cover[land == 60] = "s"
    cover[land == 50] = "c"
    cover[low] = "g"
    cover[woody] = "w"
    cover[land == 80] = "."  # Vector shorelines supply actual water geometry.

    result = {"origin": origin, "bounds": BOUNDS, "size": list(reversed(cover.shape)),
              "rows": ["".join(row) for row in cover]}
    args.output.write_text(json.dumps(result, indent=2) + "\n", encoding="utf-8")


if __name__ == "__main__":
    main()
