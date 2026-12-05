"""Build the public campus scene from versioned local inputs."""

import argparse
from collections import Counter
from hashlib import sha256
import json
from pathlib import Path
import re

from geometry import area_and_center, contains, local_projection, oriented_ring, osm_coordinates, osm_polygons
from terrain import clean_terrain, grade_sports_terrain, sample_height

ROOT = Path(__file__).resolve().parents[2]
DATA = ROOT / "data"
ENVIRONMENT = DATA / "sources/overture/campus-environment-2026-11-18.geojson"


def read(path):
    return json.loads(path.read_text(encoding="utf-8"))


def write(path, value):
    body = json.dumps(value, ensure_ascii=False, separators=(",", ":"), allow_nan=False).encode("utf-8")
    temp = path.with_suffix(path.suffix + ".tmp")
    temp.write_bytes(body)
    temp.replace(path)
    return sha256(body).hexdigest()


def osm_key(item):
    return f"osm:{item['type']}/{item['id']}"


def scene_key(item):
    # The project key is assigned at first import. Preserve it in future aliases on merges.
    return f"b-{item['type'][0]}{item['id']}"


def positive_number(value):
    match = re.fullmatch(r"\s*(\d+(?:\.\d+)?)\s*(?:m|层)?\s*", str(value))
    return float(match[1]) if match and float(match[1]) > 0 else None


def building_height(tags, area, open_height):
    height = positive_number(tags.get("height"))
    levels = positive_number(tags.get("building:levels"))
    if height and height <= 200:
        return height, "osm", levels
    if levels and levels <= 60:
        return round(levels * 3.5, 1), "osm_levels", levels
    if open_height is not None:
        return open_height["height"], "3d_globfp", None
    if area < 85:
        return 4.5, "estimate", None
    if area < 270:
        return 8.5, "estimate", None
    return (17 if area > 2300 else 13), "estimate", None


def land_kind(tags):
    if tags.get("natural") == "water" or "water" in tags:
        return "water"
    if tags.get("leisure") in ["pitch", "track"]:
        return "pitch"
    if tags.get("landuse") == "forest" or tags.get("natural") == "wood":
        return "wood"
    if tags.get("landuse") == "grass" or tags.get("leisure") == "park":
        return "green"
    return None


def build(osm, dem, configuration, ownership, environment, notes, travel_points, open_heights, landmarks, sports_grades=()):
    origin = configuration["origin"]
    project = local_projection(origin)
    terrain, repairs = clean_terrain(dem, project)
    terrain = grade_sports_terrain(terrain, sports_grades)
    features = sorted(osm["elements"], key=osm_key)
    by_key = {osm_key(feature): feature for feature in features}
    way_geometry = {
        feature["id"]: feature.get("geometry") for feature in features if feature["type"] == "way"
    }
    boundary = [project(*point) for point in osm_polygons(by_key[configuration["campusBoundary"]], way_geometry)[0][0]]
    buildings, roads, land, id_map = [], [], [], {}
    missing_geometry = []
    checked = set(notes.get("checked", []))
    for feature in features:
        key = osm_key(feature)
        tags = feature.get("tags", {})
        name = tags.get("name:zh") or tags.get("name") or ""
        is_building = tags.get("building") not in (None, "no")
        kind = land_kind(tags)
        if is_building or kind:
            polygons = [
                [oriented_ring([project(*point) for point in ring], index == 0) for index, ring in enumerate(polygon)]
                for polygon in osm_polygons(feature, way_geometry)
            ]
            polygons = [polygon for polygon in polygons if area_and_center(polygon[0])[0] > 0.01]
            if not polygons:
                missing_geometry.append(key)
            elif is_building:
                largest = max(polygons, key=lambda polygon: area_and_center(polygon[0])[0])
                _, center = area_and_center(largest[0])
                area = sum(
                    area_and_center(polygon[0])[0] - sum(area_and_center(hole)[0] for hole in polygon[1:])
                    for polygon in polygons
                )
                campus = ownership.get(key, contains(center, boundary))
                height, height_source, levels = building_height(tags, area, open_heights.get(key) if campus else None)
                label = configuration["landmarks"].get(key)
                note = notes["buildings"].get(key, {})
                aliases = list(dict.fromkeys([*note.get("aliases", []),
                    *([name] if name and note.get("name") and name != note["name"] and not note.get("replaceName") else [])]))
                buildings.append({
                    "id": scene_key(feature), "sourceId": key, "name": note.get("name", name), "polygons": polygons,
                    "center": center, "base": round(sample_height(terrain, *center), 2),
                    "area": round(area), "campus": campus, "height": height, "heightSource": height_source,
                    "levels": levels, "updated": feature.get("timestamp"), "landmark": label,
                    **({"namesSource": note.get("source", notes["source"]), "aliases": aliases, "description": note.get("description", "")}
                       if note else {}),
                    **({"checked": True} if key in checked else {}),
                    **{field: note[field] for field in ("status", "footprintNeedsReview", "duplicateOf", "partOf", "roofShape") if field in note},
                })
                id_map[key] = scene_key(feature)
            else:
                land.append({"id": key, "kind": kind, "polygons": polygons})

        if road := tags.get("highway"):
            points = [project(*point) for point in osm_coordinates(feature.get("geometry"))]
            if len(points) >= 2:
                roads.append({"id": key, "kind": road, "name": name, "points": points})
    environment_kinds = Counter()
    for feature in environment["features"]:
        kind = feature["properties"]["kind"]
        geometry = feature["geometry"]
        source = geometry["coordinates"]
        if geometry["type"] == "Polygon":
            source = [source]
        if geometry["type"] not in ("Polygon", "MultiPolygon"):
            raise ValueError(f"Invalid environment geometry {geometry['type']}")
        polygons = [
            [oriented_ring([project(*point) for point in ring], i == 0) for i, ring in enumerate(polygon)]
            for polygon in source
        ]
        land.append({"id": f"overture:{feature['id']}", "kind": kind, "polygons": polygons})
        environment_kinds[kind] += 1
    lands_by_id = {item["id"]: item for item in land}
    ids = set(id_map.values())
    places = []
    for entry in landmarks:
        place = dict(entry)
        if place.get("buildingId") and place["buildingId"] not in ids:
            raise ValueError(f"Missing landmark building {place['buildingId']}")
        if coordinates := place.pop("coordinates", None):
            place["point"] = project(*coordinates)
        if land_id := place.pop("landId", None):
            polygon = max(lands_by_id[land_id]["polygons"], key=lambda shape: area_and_center(shape[0])[0])
            place["point"] = area_and_center(polygon[0])[1]
        places.append(place)
    scene = {
        "schema": 1, "origin": origin, "sourceDate": configuration["sourceDate"],
        "boundary": boundary, "terrain": terrain, "buildings": buildings, "roads": roads, "land": land,
        "environmentSource": environment["release"],
        "travelPoints": travel_points,
        "landmarks": places,
    }
    report = {
        "sourceTimestamp": osm.get("osm3s", {}).get("timestamp_osm_base"),
        "buildings": len(buildings), "inCampus": sum(item["campus"] for item in buildings),
        "ownershipMatches": len(set(ownership) & id_map.keys()), "roads": len(roads),
        "land": dict(sorted(Counter(item["kind"] for item in land).items())),
        "supplementalEnvironment": dict(sorted(environment_kinds.items())),
        "missingGeometry": missing_geometry, "repairedElevations": repairs,
        "buildingNotes": len(set(notes["buildings"]) & id_map.keys()),
        "campusHeightSources": dict(sorted(Counter(item["heightSource"] for item in buildings if item["campus"]).items())),
    }
    return scene, report, id_map


def review_report(id_map):
    path = DATA / "intake" / "campus-review-2026-12-04.json"
    if not path.exists():
        return None
    intake = read(path)
    unmatched = set()
    for key in ("reviews", "assertions", "tasks"):
        for item in intake[key]:
            for field in ("building_id", "merge_with"):
                source = item.get(field)
                if source and source not in id_map:
                    unmatched.add(source)
    return {
        "reviews": len(intake["reviews"]), "assertions": len(intake["assertions"]),
        "tasks": len(intake["tasks"]), "unmatched": sorted(unmatched),
    }


def apply_photo_models(scene, curation):
    if scene["origin"] != curation["origin"]:
        raise ValueError("Photo model coordinates use a different campus origin")

    def ring(points):
        closed = points if points[0] == points[-1] else [*points, points[0]]
        if len(closed) < 4 or area_and_center(closed)[0] < 0.01:
            raise ValueError("Photo model footprint has no area")
        return oriented_ring(closed, True)

    def footprint(source):
        polygons = [[ring(points)] for points in source]
        parts = [area_and_center(shell) for shell, in polygons]
        area = sum(size for size, _ in parts)
        center = [round(sum(size * point[i] for size, point in parts) / area, 2) for i in range(2)]
        return {"polygons": polygons, "area": round(area), "center": center,
                "base": round(sample_height(scene["terrain"], *center), 2)}

    by_id = {item["id"]: item for item in scene["buildings"]}
    for source in curation["addedBuildings"]:
        key = source["id"]
        if key in by_id:
            raise ValueError(f"Duplicate photo model building ID: {key}")
        building = {
            "id": key, "sourceId": key, "name": source["name"], "campus": True,
            **footprint(source["footprints"]),
            "heightSource": source.get("heightSource", "photo_estimate"), "levels": None, "landmark": None, "updated": None,
            **{field: source[field] for field in ("aliases", "description", "checked", "footprintNeedsReview") if field in source},
        }
        scene["buildings"].append(building)
        by_id[key] = building
    for key, polygons in curation.get("footprintOverrides", {}).items():
        by_id[key].update(footprint(polygons))

    photo_height_preferred = set(curation.get("preferPhotoHeight", ()))
    for key, model in curation["models"].items():
        building = by_id[key]
        for volume in model["volumes"]:
            if volume["top"] <= volume.get("bottom", 0):
                raise ValueError(f"Photo model volume is inverted: {key}")
            if "ring" in volume:
                volume["ring"] = ring(volume["ring"])
        if "passages" in model:
            model["passages"] = [ring(points) for points in model["passages"]]
        building["model"] = model
        prefer_observed_levels = key in photo_height_preferred and building["heightSource"] == "3d_globfp"
        if prefer_observed_levels or building["heightSource"] in ("estimate", "photo_estimate", "imagery_estimate"):
            building["height"] = max(volume["top"] for volume in model["volumes"])
            if prefer_observed_levels or building["heightSource"] == "estimate":
                building["heightSource"] = "photo_estimate"

    for key, entrances in curation["entrances"].items():
        if len({entry["id"] for entry in entrances}) != len(entrances):
            raise ValueError(f"Duplicate entrance ID: {key}")
        by_id[key]["entrances"] = entrances

    existing_places = {item["id"] for item in scene["landmarks"]}
    for place in curation["landmarks"]:
        if place["id"] in existing_places:
            raise ValueError(f"Duplicate photo model landmark ID: {place['id']}")
        scene["landmarks"].append(place)
    scene["fixtures"] = curation["fixtures"]
    scene["groundDetails"] = curation["groundDetails"]
    scene["signs"] = curation["signs"]


def apply_sports_grounds(scene, curation):
    by_id = {item["id"]: item for item in scene["landmarks"]}
    for key, text in curation["landmarkDescriptions"].items():
        by_id[key]["description"] = text
    scene["sportSurfaceLandIds"] = curation["replacedLandIds"]
    scene["sportsGrounds"] = []
    building_ids = {item["id"] for item in scene["buildings"]}
    for entry in curation["grounds"]:
        ground = entry.copy()
        repeat = ground.pop("repeat", None)
        if "buildingId" in ground and ground["buildingId"] not in building_ids:
            raise ValueError(f"Missing sports building: {ground['buildingId']}")
        if repeat is None:
            scene["sportsGrounds"].append(ground)
            continue
        x, y, *rest = ground["plan"]
        for i in range(repeat["count"]):
            scene["sportsGrounds"].append({**ground, "id": f"{ground['id']}-{i+1}",
                "plan": [round(x + i*repeat["east"], 2), round(y + i*repeat["north"], 2), *rest]})


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--output", type=Path, default=DATA / "generated")
    args = parser.parse_args()
    sports = read(DATA / "curation" / "sports-grounds.json")
    scene, report, ids = build(
        read(DATA / "sources" / "osm" / "campus-2026-12-03.json"),
        read(DATA / "sources" / "terrain" / "terrarium-campus.json"),
        read(DATA / "curation" / "campus-config.json"),
        read(DATA / "curation" / "initial-campus-membership.json"),
        read(ENVIRONMENT),
        read(DATA / "curation" / "building-notes.json"),
        read(DATA / "curation" / "travel-points.json"),
        read(DATA / "curation" / "open-building-heights-2020.json")["buildings"],
        read(DATA / "curation" / "landmarks.json"),
        sports.get("terrainGrades", ()),
    )
    apply_photo_models(scene, read(DATA / "curation" / "photo-models.json"))
    apply_sports_grounds(scene, sports)
    report["buildings"] = len(scene["buildings"])
    report["inCampus"] = sum(item["campus"] for item in scene["buildings"])
    report["campusHeightSources"] = dict(sorted(Counter(
        item["heightSource"] for item in scene["buildings"] if item["campus"]
    ).items()))
    args.output.mkdir(parents=True, exist_ok=True)
    report["sceneSha256"] = write(args.output / "scene.json", scene)
    report["intake"] = review_report(ids)
    write(args.output / "quality.json", report)
    write(args.output / "building-ids.json", ids)
    print(json.dumps(report, ensure_ascii=True, indent=2))


if __name__ == "__main__":
    main()
