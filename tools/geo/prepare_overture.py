"""Extract bounded Overture tiles with optional pmtiles, mapbox-vector-tile and shapely."""

import argparse
from collections import Counter
from functools import lru_cache
import gzip
import json
import math
import re
from urllib.request import Request, urlopen

import mapbox_vector_tile
from pmtiles.reader import Reader
from pmtiles.tile import Compression
from shapely import make_valid
from shapely.geometry import box, mapping, shape
from shapely.ops import transform, unary_union

from compile_scene import DATA, ROOT, read

RELEASE = "2026-11-18.0"
BUCKET = f"https://overturemaps-extras-us-west-2.s3.amazonaws.com/tiles/{RELEASE}/"
SUPPLEMENT = DATA / "sources/overture/campus-environment-2026-11-18.geojson"


def tile_index(lon, lat, zoom):
    tiles = 2 ** zoom
    return (
        int((lon + 180) / 360 * tiles),
        int((1 - math.asinh(math.tan(math.radians(lat))) / math.pi) * tiles / 2),
    )


def download_tiles(theme, bounds):
    url = BUCKET + theme + ".pmtiles"

    @lru_cache(maxsize=64)
    def read_range(offset, size):
        if not 1 <= size <= 8_000_000:
            raise ValueError("Unexpected PMTiles range")
        request = Request(url, headers={"Range": f"bytes={offset}-{offset + size - 1}"})
        with urlopen(request, timeout=20) as response:
            if response.status != 206:
                raise ValueError("Expected a ranged response from the catalog")
            data = response.read(size + 1)
        if len(data) != size:
            raise ValueError("Incomplete tile response")
        return data

    reader = Reader(read_range)
    header = reader.header()
    zoom = header["max_zoom"]
    west, south, east, north = bounds
    x0, y0 = tile_index(west, north, zoom)
    x1, y1 = tile_index(east, south, zoom)
    tiles = []
    for x in range(x0, x1 + 1):
        for y in range(y0, y1 + 1):
            tile = reader.get(zoom, x, y)
            if tile:
                if header["tile_compression"] == Compression.GZIP:
                    tile = gzip.decompress(tile)
                tiles.append({"x": x, "y": y, "layers": mapbox_vector_tile.decode(tile)})
    return {"source": url, "zoom": zoom, "tiles": tiles}


def save(path, data):
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(data, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")


def raw_osm_source(properties):
    for source in json.loads(properties.get("sources", "[]")):
        if source.get("provider") == "osm":
            match = re.match(r"([wr])(\d+)@", source.get("record_id", ""))
            if match:
                kind = "way" if match[1] == "w" else "relation"
                return f"osm:{kind}/{match[2]}"
    return None


def layer_features(data, layer_name, bounds):
    area = box(*bounds)
    for tile in data["tiles"]:
        layer = tile["layers"].get(layer_name)
        if layer is None:
            continue
        tiles = 2 ** data["zoom"]
        extent = layer["extent"]

        def degrees(x, y):
            lon = (tile["x"] + x / extent) * 360 / tiles - 180
            lat = math.degrees(math.atan(math.sinh(math.pi * (1 - 2 * (tile["y"] + 1 - y / extent) / tiles))))
            return lon, lat

        for item in layer["features"]:
            geometry = transform(degrees, shape(item["geometry"]))
            if geometry.intersects(area):
                geometry = make_valid(geometry).intersection(area)
                if not geometry.is_empty:
                    yield item["properties"], geometry


def polygons(geometry):
    if geometry.geom_type == "Polygon":
        yield geometry
    elif hasattr(geometry, "geoms"):
        for part in geometry.geoms:
            yield from polygons(part)


def save_environment(data, bounds, osm_ids):
    collected = {}
    classes = {("water", "ocean"): "coast", ("land", "wood"): "wood", ("land", "beach"): "sand"}
    for layer in ("water", "land"):
        for properties, geometry in layer_features(data, layer, bounds):
            kind = classes.get((layer, properties.get("class")))
            if not kind or raw_osm_source(properties) in osm_ids:
                continue
            entry, parts = collected.setdefault(properties["id"], ({
                "kind": kind, "sources": json.loads(properties["sources"]),
            }, []))
            parts.extend(polygons(geometry))
    result = []
    for identifier, (properties, parts) in sorted(collected.items()):
        if parts:
            result.append({
                "type": "Feature", "id": identifier, "properties": properties,
                "geometry": mapping(unary_union(parts)),
            })
    save(SUPPLEMENT, {
        "type": "FeatureCollection", "source": data["source"], "release": RELEASE,
        "tileZoom": data["zoom"], "features": result,
    })
    return Counter(item["properties"]["kind"] for item in result)


def compare_buildings(data, bounds, originals):
    features = {props["id"]: props for props, _ in layer_features(data, "building", bounds)}
    counts = Counter()
    extra_heights = []
    for props in features.values():
        source = raw_osm_source(props)
        counts["insideBounds"] += 1
        counts["sameOsmSource" if source in originals else "candidateOnly"] += 1
        if props.get("height") or props.get("num_floors"):
            counts["withHeightOrFloors"] += 1
            baseline = originals.get(source, {})
            if str(props.get("height")) != str(baseline.get("height")) or (
                props.get("num_floors") and str(props.get("num_floors")) != str(baseline.get("building:levels"))
            ):
                extra_heights.append({"id": props["id"], "source": source, "properties": props})
    return {"source": data["source"], "buildings": dict(counts), "candidateHeights": extra_heights}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--refresh", action="store_true")
    args = parser.parse_args()
    cache = ROOT / "local/reference/overture"
    bounds = read(DATA / "sources/terrain/terrarium-campus.json")["meta"]["bbox"]
    originals = {
        f"osm:{item['type']}/{item['id']}": item.get("tags", {})
        for item in read(DATA / "sources/osm/campus-2026-12-03.json")["elements"]
    }
    data = {}
    for theme in ["base", "buildings"]:
        path = cache / f"{theme}.json"
        if not path.exists() or args.refresh:
            save(path, download_tiles(theme, bounds))
        data[theme] = read(path)
    ground = save_environment(data["base"], bounds, originals)
    report = compare_buildings(data["buildings"], bounds, originals)
    report["appliedEnvironment"] = dict(ground)
    save(cache / "comparison.json", report)
    print(json.dumps(report, ensure_ascii=True))


if __name__ == "__main__":
    main()
