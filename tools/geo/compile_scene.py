"""Build the public campus scene from versioned local inputs."""

import argparse
from collections import Counter
from hashlib import sha256
import json
from math import hypot, isfinite
from pathlib import Path
import re

from geometry import area_and_center, contains, local_projection, oriented_ring, osm_coordinates, osm_polygons
from terrain import clean_terrain, cut_terrain, distance_to_segments, grade_avenue, grade_sports_terrain, sample_height, subdivide_terrain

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


def compact_coordinates(value):
    """Serialize whole metres and whole degrees without a redundant .0 suffix."""
    if isinstance(value, list):
        return [compact_coordinates(item) for item in value]
    if isinstance(value, dict):
        return {key: compact_coordinates(item) for key, item in value.items()}
    return int(value) if isinstance(value, float) and value.is_integer() else value


def index_facades(volume, polygons):
    """Share identical wall finishes and retain the surveyed direction of each edge."""
    if not volume.get("facades"):
        return
    if "box" in volume:
        x, y, width, depth, *rotation = volume["box"]
        if rotation and rotation[0] != 0:
            return
        ring = [(x + u*width/2, y + v*depth/2) for u,v in
                [(-1,-1),(1,-1),(1,1),(-1,1),(-1,-1)]]
    elif "ring" in volume:
        ring = list(map(tuple, volume["ring"]))
    elif len(polygons) == 1 and len(polygons[0]) == 1:
        ring = list(map(tuple, polygons[0][0]))
    else:
        return
    edges = {}
    for index, (a, b) in enumerate(zip(ring, ring[1:]), 1):
        edges[a, b] = index
        edges[b, a] = -index
    styles = {}
    seen = set()
    for facade in volume["facades"]:
        index = edges.get(tuple(map(tuple, facade["edge"])))
        if index is None or abs(index) in seen:
            return
        seen.add(abs(index))
        style = {k: v for k, v in facade.items() if k != "edge"}
        key = json.dumps(style, sort_keys=True)
        styles.setdefault(key, {"edges": [], **style})["edges"].append(index)
    del volume["facades"]
    volume["indexedFacades"] = list(styles.values())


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


def revise_boundary(boundary, revisions):
    loop = boundary[:-1]
    for revision in revisions:
        start = loop.index(revision["after"])
        end = loop.index(revision["before"])
        if start > end:
            loop = loop[start:] + loop[:start]
            start, end = 0, loop.index(revision["before"])
        loop[start + 1:end] = revision["points"]
    return [*loop, loop[0]]


def build(osm, dem, configuration, ownership, environment, notes, travel_points, open_heights, landmarks, sports_grades=(), site_cuts=(), waterfront=None):
    origin = configuration["origin"]
    project = local_projection(origin)
    terrain, repairs = clean_terrain(dem, project)
    terrain = grade_sports_terrain(terrain, sports_grades)
    if site_cuts:
        terrain = grade_sports_terrain(subdivide_terrain(terrain), site_cuts, cut_only=True)
    features = sorted(osm["elements"], key=osm_key)
    by_key = {osm_key(feature): feature for feature in features}
    way_geometry = {
        feature["id"]: feature.get("geometry") for feature in features if feature["type"] == "way"
    }
    if waterfront:
        for source, level in waterfront['waterLevels'].items():
            for polygon in osm_polygons(by_key[source], way_geometry):
                ring = [project(*point) for point in polygon[0]]
                terrain = cut_terrain(terrain, ring, level - .28, 7, closed=True)
        for path in waterfront['promenades']:
            terrain = cut_terrain(terrain, path['points'], path['height'] - .28, 4.5, clearance=4)
        approach, gate, *_ = [project(*point) for point in osm_coordinates(by_key[waterfront['splitRoad']]['geometry'])]
        terrain = grade_avenue(terrain, gate, approach, waterfront['roadProfile']['width'] / 2)
    boundary = [project(*point) for point in osm_polygons(by_key[configuration["campusBoundary"]], way_geometry)[0][0]]
    boundary = revise_boundary(boundary, configuration.get("boundaryRevisions", ()))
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
                    "levels": levels, "landmark": label,
                    **({"namesSource": note.get("source", notes["source"]), "aliases": aliases, "description": note.get("description", "")}
                       if note else {}),
                    **({"checked": True} if key in checked else {}),
                    **{field: note[field] for field in ("status", "footprintNeedsReview", "duplicateOf", "partOf", "roofShape", "roofColor") if field in note},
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
        if "baseElevation" in model:
            building["base"] = model["baseElevation"]
            model = {key: value for key, value in model.items() if key != "baseElevation"}
        for volume in model["volumes"]:
            if volume["top"] <= volume.get("bottom", 0):
                raise ValueError(f"Photo model volume is inverted: {key}")
            if "ring" in volume:
                volume["ring"] = ring(volume["ring"])
            if "roofBeds" in volume:
                volume["roofBeds"] = [ring(points)[:-1] for points in volume["roofBeds"]]
        if "passages" in model:
            model["passages"] = [ring(points) for points in model["passages"]]
        building["model"] = model
        prefer_observed_levels = key in photo_height_preferred and building["heightSource"] == "3d_globfp"
        if prefer_observed_levels or building["heightSource"] in ("estimate", "photo_estimate", "imagery_estimate"):
            building["height"] = max(volume["top"] + volume.get("roofRise", 0) for volume in model["volumes"])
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
    replaced = set(curation["replacedLandIds"])
    scene["sportSurfaceLandIds"] = curation["replacedLandIds"]
    scene["land"] = [feature for feature in scene["land"] if feature["id"] not in replaced]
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


def apply_campus_site(scene, curation):
    for channel in curation.get("channels", []):
        banks = channel["banks"]
        if len(banks) < 2 or channel["depth"] <= 0:
            raise ValueError(f"Invalid channel: {channel['id']}")
        polygons = []
        for (right, left), (next_right, next_left) in zip(banks, banks[1:]):
            ring = [right, next_right, next_left, left, right]
            corners = ring[:-1]
            turns = [((b[0]-a[0])*(c[1]-b[1]) - (b[1]-a[1])*(c[0]-b[0]))
                     for a, b, c in zip(corners, corners[1:]+corners[:1], corners[2:]+corners[:2])]
            if min(turns) <= 0 or area_and_center(ring)[0] < .1:
                raise ValueError(f"Reversed or collapsed channel section: {channel['id']}")
            polygons.append([ring])
        scene["land"].append({"kind": "water", "id": channel["id"], "polygons": polygons,
                              "channelDepth": channel["depth"], "pipedSections": channel.get("pipedSections", [])})
    scene["terrain"] = grade_sports_terrain(scene["terrain"], curation.get("courtyardGrades", ()))
    for path in curation.get("pathCuts", ()):
        scene["terrain"] = cut_terrain(scene["terrain"], path["points"], path["height"],
                                       path["blend"], clearance=path["clearance"])
    terraces = {terrace["id"]: terrace for terrace in curation["terraces"]}
    stairs = []
    for entry in curation["stairs"]:
        stair = entry.copy()
        terrace = terraces[stair.pop("terrace")]
        if stair["bottom"] >= terrace["height"] or stair["steps"] < 1 or stair["lower"] == stair["upper"]:
            raise ValueError(f"Invalid stair leading to {terrace['id']}")
        stairs.append({**stair, "top": terrace["height"]})
    scene["site"] = {"terraces": list(terraces.values()), "stairs": stairs, "treeRows": curation["treeRows"],
                     "railings": curation.get("railings", []),
                     "waterPlants": curation.get("waterPlants", []), "stonePaths": curation.get("stonePaths", [])}
    if house := curation.get("swanHouse"):
        scene["site"]["swanHouse"] = house
    if ramps := curation.get("ramps"):
        if any(ramp["from"] == ramp["to"] or ramp["width"] <= 0 for ramp in ramps):
            raise ValueError("A ramp needs two distinct endpoints and a positive width")
        scene["site"]["ramps"] = ramps
    if walkways := curation.get("walkways"):
        for path in walkways:
            if path["width"] <= 0 or len(path["points"]) < 2 or any(
                len(point) != 3 for point in path["points"]
            ) or any(a[:2] == b[:2] for a, b in zip(path["points"], path["points"][1:])):
                raise ValueError(f"Invalid walkable path: {path['id']}")
            bank = path.get("bankRise")
            if bank is not None and (len(bank) != len(path["points"]) or any(h < 0 for h in bank)):
                raise ValueError(f"Invalid retaining wall profile: {path['id']}")
            edge = path.get("bankEdge")
            if edge is not None and (bank is None or len(edge) != len(bank) or any(len(p) != 3 for p in edge)):
                raise ValueError(f"Invalid upper bank edge: {path['id']}")
        scene["site"]["walkways"] = walkways
    scene["groundDetails"].extend(curation["paving"])


def apply_street_details(scene, curation):
    overrides = curation["roadAlignments"]
    covered = list(curation["coveredRoads"])
    roads = {road["id"]: road for road in scene["roads"]}
    for road in curation.get("addedRoads", []):
        if road["id"] in roads or len(road["points"]) < 2:
            raise ValueError(f"Invalid new road: {road['id']}")
        road = road.copy()
        finish = road.pop("finish", None)
        scene["roads"].append(road)
        roads[road["id"]] = road
        if finish:
            covered.append(road["id"])
            scene["groundDetails"].append({**finish, "points": road["points"]})
    for key, points in overrides.items():
        roads[key]["points"] = points
    for key, finish in curation.get("roadFinishes", {}).items():
        covered.append(key)
        scene["groundDetails"].append({**finish, "points": roads[key]["points"]})
    for key in (*curation["roads"], *covered):
        if key not in roads:
            raise ValueError(f"Missing road for street detail: {key}")
    scene["streets"] = {key: value for key, value in curation.items()
                        if key not in {"roadAlignments", "addedRoads", "roadFinishes", "fixtures", "treeRows"}}
    scene["streets"]["coveredRoads"] = covered
    scene["fixtures"].extend(curation["fixtures"])
    scene["site"]["treeRows"].extend(curation["treeRows"])


def apply_landscape(scene, districts):
    # Keep photo references in the authoring data. Visitors use the same compact
    # surface and fixture collections as older maps and offline exports.
    for district in districts:
        # Soil, flowers and fence collision share the same four corners.
        for surface in district.get("surfaces", ()):
            if "flowerBed" not in surface:
                continue
            corners = surface["outline"]
            if len(corners) != 4 or len({tuple(p) for p in corners}) != 4 or surface["material"] != "mulch":
                raise ValueError(f"Invalid planting bed in {district['area']}")
            scene["site"]["railings"].append({
                "points": [*corners, corners[0]], "pickets": "#f2f0e4", "bedRise": surface["rise"]
            })
        for key in ("surfaces", "curbs", "crossings", "markings", "planters"):
            scene["streets"][key].extend(district.get(key, ()))
        scene["site"]["treeRows"].extend(district.get("treeRows", ()))
        scene["site"]["railings"].extend(district.get("railings", ()))
        scene["groundDetails"].extend(district.get("groundDetails", ()))
        scene["fixtures"].extend(district.get("fixtures", ()))


def align_crossings(scene):
    roads = {road["id"]: road for road in scene["roads"]}
    profiles = scene["streets"]["roads"]
    aligned = []
    for crossing in scene["streets"]["crossings"]:
        road_id = crossing["roadId"]
        road = roads[road_id]
        profile = profiles.get(road_id, {})
        east, north = crossing["at"]
        segments = []
        for (ax, ay), (bx, by) in zip(road["points"], road["points"][1:]):
            dx, dy = bx - ax, by - ay
            length = hypot(dx, dy)
            if not length:
                continue
            along = max(0, min(length, ((east - ax) * dx + (north - ay) * dy) / length))
            x, y = ax + along * dx / length, ay + along * dy / length
            segments.append((hypot(x - east, y - north), x, y, -dy / length, dx / length))
        offset, x, y, nx, ny = min(segments)
        if offset > 6:
            raise ValueError(f"Crossing {crossing['at']} is too far from {road_id}")
        half = (crossing.get("span") or profile["width"] - .28) / 2
        pavement = max((surface["rise"] for surface in scene["streets"]["surfaces"]
                        if surface["material"] not in {"turf", "dormant", "planting", "mulch"}
                        and contains([x, y], surface["outline"])), default=.955)
        aligned.append({
            "from": [round(x - nx * half, 2), round(y - ny * half, 2)],
            "to": [round(x + nx * half, 2), round(y + ny * half, 2)],
            "width": crossing["width"],
            # An explicit paint level takes precedence where the road cuts a higher plaza.
            "rise": crossing.get("rise", max(.989 if profile.get("fourLanes") else .976, pavement + .018)),
        })
    scene["streets"]["crossings"] = aligned


def apply_ground_cover(scene, source):
    columns, rows = source["size"]
    west, south, east, north = source["bounds"]
    if (source["origin"] != scene["origin"] or not (west < east and south < north)
            or columns < 2 or rows < 2 or len(source["rows"]) != rows
            or any(len(row) != columns or set(row) - set(".cgsw") for row in source["rows"])):
        raise ValueError("Invalid campus ground cover grid")
    # Remote sensing is used to place woodland, not to classify the visible paved surface.
    scene["groundCover"] = {key: source[key] for key in ("bounds", "size")}
    patches = []
    for patch in read(DATA / "curation" / "roadside.json"):
        outline = patch["outline"]
        if (patch["cover"] not in {"wood", "lawn"} or len(outline) < 3
                or any(not (west <= x <= east and south <= y <= north) for x, y in outline)):
            raise ValueError(f"Invalid roadside cover at {patch['area']}")
        patches.append({"cover": patch["cover"], "outline": outline})
    scene["groundCover"]["patches"] = patches
    scene["groundCover"]["rows"] = [row.translate(str.maketrans("csg", "...")) for row in source["rows"]]
    scene["land"] = [land for land in scene["land"] if land["kind"] not in {"green", "wood"}]


def apply_south_gate(scene, source):
    scene['waterLevels'] = source['waterLevels']
    land = {feature['id']: feature for feature in scene['land']}
    for lake_id, park_id in source['lakeParks'].items():
        for shoreline, *_ in land[lake_id]['polygons']:
            park = next((polygon for polygon in land[park_id]['polygons']
                         if all(contains(point, polygon[0]) for point in shoreline)), None)
            if park is None:
                raise ValueError(f"The landscaped area does not surround {lake_id}")
            park.append(oriented_ring(shoreline, False))
    road = next(road for road in scene['roads'] if road['id'] == source['splitRoad'])
    approach, gate, *outside = road['points']
    road['points'] = [gate, *outside]
    connector = next(road for road in scene['roads'] if road['id'] == source['connector'])
    throat = source['gatePassage']
    scene['roads'].extend([
        {**road, 'id': 'south-gate-avenue', 'points': [gate, throat['end']]},
        {**road, 'id': 'south-lake-avenue', 'points': [throat['end'], approach, connector['points'][0]]},
    ])
    scene['streets']['roads']['south-gate-avenue'] = {
        **source['roadProfile'], 'width': throat['width'], 'sidewalk': throat['sidewalk'],
    }
    scene['streets']['roads']['south-lake-avenue'] = source['roadProfile']
    scene['streets']['coveredRoads'].append(connector['id'])
    scene['streets']['surfaces'].extend(source['surfaces'])
    scene['streets']['crossings'].extend(source['crossings'])
    scene['site']['treeRows'].extend(source['treeRows'])
    scene['fixtures'].extend(source['fixtures'])
    terrain = scene['terrain']
    for path in source['promenades']:
        points, width, level = path['points'], path['width'], path['height']
        half = width / 2
        def bank_edge(offset):
            outline = []
            for i, (x, y) in enumerate(points):
                ax, ay = points[max(0, i - 1)]
                bx, by = points[min(len(points) - 1, i + 1)]
                dx, dy = bx - ax, by - ay
                span = hypot(dx, dy)
                outline.append([round(x - dy / span * offset, 2), round(y + dx / span * offset, 2)])
            return outline
        scene['site']['terraces'].append({'id': path['id'], 'height': level, 'paving': 'turf', 'color': '#859764',
                                          'outline': bank_edge(half) + bank_edge(-half)[::-1]})
        scene['site']['railings'].append({'points': bank_edge(path['railSide'] * (half - .16)), 'floor': level})
        flight = path['stair']
        top = round(sample_height(terrain, *flight['upper']) + 1.08, 2)
        if top <= level:
            raise ValueError(f"The approach to {path['id']} should slope down")
        scene['site']['stairs'].append({**flight, 'bottom': level, 'top': top,
                                        'steps': max(3, round((top - level) / .17))})


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--output", type=Path, default=DATA / "generated")
    args = parser.parse_args()
    sports = read(DATA / "curation" / "sports-grounds.json")
    site = read(DATA / "curation" / "campus-site.json")
    south_gate = read(DATA / "curation" / "south-gate.json")
    configuration = read(DATA / "curation" / "campus-config.json")
    scene, report, ids = build(
        read(DATA / "sources" / "osm" / "campus-2026-12-03.json"),
        read(DATA / "sources" / "terrain" / "terrarium-campus.json"),
        configuration,
        read(DATA / "curation" / "initial-campus-membership.json"),
        read(ENVIRONMENT),
        read(DATA / "curation" / "building-notes.json"),
        read(DATA / "curation" / "travel-points.json"),
        read(DATA / "curation" / "open-building-heights-2020.json")["buildings"],
        read(DATA / "curation" / "landmarks.json"),
        sports.get("terrainGrades", ()),
        site.get("cuts", ()),
        south_gate,
    )
    apply_photo_models(scene, read(DATA / "curation" / "photo-models.json"))
    perimeter_gates = configuration.get("perimeterGates", {})
    if perimeter_gates:
        gate_ids = {place["id"] for place in scene["landmarks"] if place["kind"] == "gate" and place.get("point")}
        def valid_opening(width):
            lengths = width if isinstance(width, list) and len(width) == 2 else [width]
            return all(type(n) in (int, float) and isfinite(n) and n > 0 for n in lengths)
        if set(perimeter_gates) - gate_ids or not all(map(valid_opening, perimeter_gates.values())):
            raise ValueError("Campus perimeter openings must refer to located gates with a positive width")
        scene["perimeterGates"] = perimeter_gates
    apply_sports_grounds(scene, sports)
    apply_campus_site(scene, site)
    apply_street_details(scene, read(DATA / "curation" / "street-details.json"))
    apply_south_gate(scene, south_gate)
    apply_landscape(scene, read(DATA / "curation" / "campus-landscape.json"))
    align_crossings(scene)
    apply_ground_cover(scene, read(DATA / "curation" / "ground-cover.json"))
    heights = scene["terrain"]["heights"]
    # Match the DEM grid's 20 cm vertical sampling. Authored platforms and stairs
    # retain their separate surveyed or estimated elevations.
    decimetres = [round(height * 5) for height in heights]
    scene["terrain"]["heights"] = [level // 5 if level % 5 == 0 else level / 5 for level in decimetres]
    # Keep the first map download small without rounding the surveyed campus geometry.
    def background_point(point, grid):
        values = [round(value * grid) / grid for value in point]
        return [int(value) if value == int(value) else value for value in values]

    for building in scene["buildings"]:
        for volume in building.get("model", {}).get("volumes", []):
            # An omitted volume outline inherits the complete building polygon,
            # including the same vertex order for its facade and equipment edges.
            if "ring" in volume and not volume.get("walkableTop") and building["polygons"] == [[volume["ring"]]]:
                del volume["ring"]
            index_facades(volume, building["polygons"])
        if building["campus"] or "model" in building:
            continue
        grid = 1 if hypot(*building["center"]) > 1000 else 2
        polygons = [[[background_point(point, grid) for point in ring] for ring in polygon] for polygon in building["polygons"]]
        if all(len({tuple(point) for point in ring[:-1]}) == len(ring) - 1 for polygon in polygons for ring in polygon):
            building.update(polygons=polygons, center=background_point(building["center"], grid))
    # Keep campus streets and gate approaches at survey precision. Background
    # roads use a finer grid than the surrounding buildings at both distances.
    boundary = scene["boundary"]
    edges = list(zip(boundary, boundary[1:] + boundary[:1]))
    road_nodes = {tuple(point) for road in scene["roads"] for point in road["points"]}
    reduced = {point: tuple(background_point(point, 2 if hypot(*point) > 1000 else 4))
               if not contains(point, boundary) and distance_to_segments(point, edges) > 12 else point
               for point in road_nodes}
    counts = Counter(reduced.values())
    for road in scene["roads"]:
        road["points"] = [list(reduced[tuple(p)]) if counts[reduced[tuple(p)]] == 1 else p for p in road["points"]]
    # Keep campus draw/pick order stable. Nearby background footprints share
    # coordinate prefixes when serialized together for the first map download.
    scene["buildings"].sort(key=lambda b: (0, 0) if b["campus"] else (1, b["center"][0]))
    # Group the geometry, rendering attributes and source identifiers in the
    # background records so the repeated fields compress together.
    background_fields = ("polygons", "center", "base", "area", "height", "campus",
                         "levels", "landmark", "heightSource", "name", "sourceId", "id")
    scene["buildings"] = [b if b["campus"] else {**{k: b[k] for k in background_fields if k in b}, **b}
                          for b in scene["buildings"]]
    # Tree rows come from several surveys. Emit their common attributes in
    # the same order and retain any survey-specific fields.
    tree_fields = ("type", "size", "spacing", "points")
    scene["site"]["treeRows"] = [{**{k: row[k] for k in tree_fields if k in row}, **row}
                                for row in scene["site"]["treeRows"]]
    # Stable field order across surveys; keep the order of all rendered objects.
    scene["site"] = dict(sorted(scene["site"].items()))
    for key in ("fixtures", "signs"):
        scene[key] = [dict(sorted(prop.items())) for prop in scene[key]]
    report["roads"] = len(scene["roads"])
    report["buildings"] = len(scene["buildings"])
    report["inCampus"] = sum(item["campus"] for item in scene["buildings"])
    report["campusHeightSources"] = dict(sorted(Counter(
        item["heightSource"] for item in scene["buildings"] if item["campus"]
    ).items()))
    args.output.mkdir(parents=True, exist_ok=True)
    # Group land cover and named features before the much larger
    # footprint collection so their repeated fields share a gzip window.
    scene = {**{key: scene[key] for key in ("schema", "origin", "sourceDate", "boundary",
                                           "land", "groundCover", "sportsGrounds", "landmarks", "signs", "fixtures")}, **scene}
    scene["terrain"] = scene.pop("terrain")
    report["sceneSha256"] = write(args.output / "scene.json", compact_coordinates(scene))
    report["intake"] = review_report(ids)
    write(args.output / "quality.json", report)
    write(args.output / "building-ids.json", ids)
    print(json.dumps(report, ensure_ascii=True, indent=2))


if __name__ == "__main__":
    main()
