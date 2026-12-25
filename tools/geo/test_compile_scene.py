import json
import math
from pathlib import Path
import subprocess
import sys
from tempfile import TemporaryDirectory
import unittest

from compile_scene import building_height
from geometry import area_and_center, closed_ring, contains, oriented_ring, osm_polygons, signed_twice_area
from terrain import clean_terrain, sample_height


class GeometryTest(unittest.TestCase):
    def test_close_and_orient_concave_ring(self):
        ring = closed_ring([(0, 0), (4, 0), (4, 4), (3, 1), (0, 4)])
        self.assertEqual(ring[0], ring[-1])
        self.assertAlmostEqual(area_and_center(ring)[0], 10)
        self.assertGreater(signed_twice_area(oriented_ring(ring, True)), 0)
        self.assertLess(signed_twice_area(oriented_ring(ring, False)), 0)

    def test_multipolygon_preserves_inner_ring(self):
        def geometry(*points):
            return [{"lon": x, "lat": y} for x, y in points]

        ways = {
            1: geometry((0, 0), (10, 0), (10, 10)),
            2: geometry((0, 0), (0, 10), (10, 10)),
            3: geometry((3, 3), (5, 3), (5, 5), (3, 5), (3, 3)),
        }
        relation = {
            "type": "relation",
            "members": [
                {"type": "way", "ref": 1, "role": "outer"},
                {"type": "way", "ref": 2, "role": "outer"},
                {"type": "way", "ref": 3, "role": "inner"},
            ],
        }
        polygons = osm_polygons(relation, ways)
        self.assertEqual([len(polygon) for polygon in polygons], [2])
        self.assertEqual(polygons[0][1][0], (3, 3))

    def test_invalid_elevation_is_repaired_before_sampling(self):
        terrain, repairs = clean_terrain(
            {"meta": {"bbox": [0, 0, 2, 2]}, "z": [[-500, 4], [8, 16]]},
            lambda longitude, latitude: [longitude, latitude],
        )
        self.assertEqual(len(repairs), 1)
        self.assertEqual(terrain["heights"], [8, 4, 8, 16])
        self.assertEqual(sample_height(terrain, 1, 1), 12)
        self.assertEqual(sample_height(terrain, 1.5, 1.5), 8)
        self.assertEqual(sample_height(terrain, .5, .5), 10)


class RebuildTest(unittest.TestCase):
    def test_osm_tags_take_priority_over_open_height_estimates(self):
        estimate = {"height": 22}
        self.assertEqual(building_height({"height": "25 m", "building:levels": "6"}, 900, estimate), (25, "osm", 6))
        self.assertEqual(building_height({"building:levels": "6"}, 900, estimate), (21, "osm_levels", 6))

    def test_command_rebuilds_same_bytes_in_two_directories(self):
        compiler = Path(__file__).with_name("compile_scene.py")
        with TemporaryDirectory() as workspace:
            out = Path(workspace)
            left, right = out / "a", out / "b"
            for target in [left, right]:
                subprocess.run(
                    [sys.executable, str(compiler), "--output", str(target)],
                    check=True, capture_output=True,
                )
            for filename in ["scene.json", "quality.json", "building-ids.json"]:
                self.assertEqual((left / filename).read_bytes(), (right / filename).read_bytes())
            quality = json.loads((left / "quality.json").read_bytes())
            self.assertEqual((quality["buildings"], quality["inCampus"], quality["ownershipMatches"]), (631, 73, 25))
            self.assertEqual(len(quality["repairedElevations"]), 5)
            self.assertEqual(quality["missingGeometry"], [])
            scene = json.loads((left / "scene.json").read_bytes())
            buildings = scene["buildings"]
            cover = scene["groundCover"]["rows"]
            self.assertEqual(set("".join(cover)), {".", "w"})
            self.assertEqual(quality["buildingNotes"], 43)
            self.assertEqual(sum("roofColor" in building for building in buildings), 12)
            by_source = {building["sourceId"]: building for building in buildings}
            self.assertEqual(by_source["osm:way/970258576"]["name"], "南辰楼")
            self.assertIn("临时图书馆", by_source["osm:way/286755081"]["aliases"])
            self.assertEqual(by_source["osm:way/286742960"]["name"], "风雨操场")
            self.assertNotIn("风雨操场", by_source["osm:way/426074847"].get("aliases", []))
            self.assertEqual(quality["campusHeightSources"], {
                "3d_globfp": 4, "estimate": 2, "osm_levels": 2, "photo_estimate": 65,
            })
            self.assertEqual(sum(building.get("checked", False) for building in buildings), 69)
            for suffix in ("170", "667", "128", "207"):
                house = by_source["osm:way/286742" + suffix]
                self.assertTrue(house["campus"] and house["checked"])
                self.assertEqual(house["heightSource"], "photo_estimate")
                self.assertFalse(house.get("landmark"))
                self.assertFalse(any(poi.get("buildingId") == house["id"] for poi in scene["landmarks"]))
            self.assertTrue(by_source["b-local-academician-lodge"]["campus"])
            for parent, parts in {
                "b-w287735452": ("288426814", "288426890"),
                "b-w288426855": ("288427196", "288427296"),
            }.items():
                for part in parts:
                    wing = by_source["osm:way/" + part]
                    self.assertEqual(wing["partOf"], parent)
                    self.assertNotIn("duplicateOf", wing)
                    self.assertTrue(wing["model"]["volumes"])
            self.assertEqual(by_source["osm:way/286743132"]["name"], "学2")
            dorms = [by_source[f"osm:way/{id}"] for id in (286743099, 286743132)]
            self.assertTrue(all(len(building["polygons"]) == 2 and building["area"] > 1000 for building in dorms))
            self.assertEqual(len([poi for poi in scene["landmarks"] if poi.get("buildingId") == "b-w286743242"]),5)
            self.assertTrue(any(item.get("landmarkId") == "confucius-statue" and item["kind"] == "figure"
                                for item in scene["fixtures"]))
            self.assertEqual(by_source["osm:way/221407444"]["name"], "学5")
            self.assertEqual(by_source["osm:way/228341736"]["name"], "学思楼")
            self.assertEqual(by_source["osm:way/286743157"]["status"], "demolished")
            self.assertEqual(by_source["osm:way/1080872961"]["duplicateOf"], "b-w286743100")
            self.assertEqual(by_source["osm:way/431877036"]["partOf"], "b-w431877037")
            self.assertEqual(len([poi for poi in scene["landmarks"] if poi.get("buildingId") == "b-w228341941"]),3)
            gate = next(place for place in scene["landmarks"] if place["id"] == "campus-gate")
            self.assertEqual((gate["name"], gate["buildingId"]), ("南校门", "b-local-campus-gate"))
            self.assertEqual(len(by_source["b-local-campus-gate"]["polygons"]), 2)
            southwest = next(place for place in scene["landmarks"] if place["id"] == "southwest-gate")
            self.assertEqual(southwest["buildingId"], "b-local-southwest-gate")
            self.assertFalse(by_source["osm:way/286742284"]["campus"])
            for way in ("osm:way/286742871", "osm:way/286743055"):
                building = by_source[way]
                self.assertFalse(building["campus"], way)
                self.assertFalse(any(contains(point, scene["boundary"])
                                     for outer, *_ in building["polygons"] for point in outer), way)
            for landmark_id in ("dorm-17", "parcel-station"):
                place = next(place for place in scene["landmarks"] if place["id"] == landmark_id)
                self.assertTrue(contains(place["point"], scene["boundary"]), landmark_id)
            self.assertFalse(contains([-350, 240], scene["boundary"]))
            self.assertTrue(contains(by_source["b-local-waste-station"]["center"], scene["boundary"]))
            northwest = next(place for place in scene["landmarks"] if place["id"] == "northwest-gate")
            self.assertEqual((northwest["name"], northwest["kind"]), ("西北门", "gate"))
            self.assertEqual(set(scene["perimeterGates"]), {
                "campus-gate", "southwest-gate", "northwest-gate", "east-gate", "wenhuayuan-gate",
            })
            self.assertTrue(any(sign.get("buildingId") == southwest["buildingId"] for sign in scene["signs"]))
            self.assertEqual(by_source["b-local-gymnasium"]["name"], "体育馆")
            self.assertEqual(by_source["b-local-badminton-hall"]["name"], "羽毛球馆")
            self.assertEqual(len([ground for ground in scene["sportsGrounds"]
                                  if ground.get("buildingId") == "b-local-badminton-hall"]), 8)
            sand_court = next(ground for ground in scene["sportsGrounds"] if ground["id"] == "beach-volleyball-lines")
            self.assertEqual((sand_court["kind"], sand_court["tone"]), ("volleyball", "sand"))
            courts = scene["sportsGrounds"]
            rows = [
                (prefix, [ground for ground in courts if ground["id"].startswith(prefix)])
                for prefix in ("west-basketball-north-", "west-basketball-south-", "west-tennis-",
                               "north-tennis-upper-", "north-tennis-lower-")
            ]
            for prefix, row in rows:
                playable = [ground for ground in row if ground["kind"] in ("basketball", "tennis")]
                self.assertEqual(len(playable), 6, prefix)
                self.assertTrue(all(ground["equipment"] for ground in playable), prefix)
            self.assertGreater(min(ground["plan"][1] for ground in rows[3][1]),
                               max(ground["plan"][1] for ground in rows[4][1]) + 25)
            turf = [sample_height(scene["terrain"], x, y) for x in [-36, 15] for y in [47, 130]]
            self.assertLess(max(turf) - min(turf), 0.35)
            site = scene["site"]
            platform = next(terrace for terrace in site["terraces"] if terrace["id"] == "gym-forecourt")
            # The dorm courtyard also has seating steps, outside the athletics grounds.
            seating = [s for s in site["stairs"] if "seating" in s and s["lower"][1] > 0]
            stands = [s for s in seating if "upperEdge" not in s]
            bend = [s for s in seating if "upperEdge" in s]
            pad = next(t for t in site["terraces"] if t["id"] == "track-bend")
            self.assertTrue(all(s["top"] == platform["height"] == pad["height"] for s in seating))
            self.assertGreaterEqual(len(bend), 6)
            for i, sector in enumerate(bend):
                self.assertEqual(sector["upperEdge"], pad["outline"][i:i+2])
                self.assertEqual(len(sector["lowerEdge"]), 2)
                if i:
                    self.assertEqual(bend[i-1]["lowerEdge"][1], sector["lowerEdge"][0])
                    for attr in ("steps", "bottom", "top"):
                        self.assertEqual(bend[i-1][attr], sector[attr])
            # Surveyed stone stairs and the rostrum fill the intervals between colours.
            runs = [(s["lower"][1]-s["width"]/2, s["lower"][1]+s["width"]/2)
                    for s in site["stairs"] if s["upper"][0] == -66.2]
            stage = next(t for t in site["terraces"] if t["id"] == "gym-stage")
            runs.append((stage["outline"][0][1], stage["outline"][2][1]))
            runs.sort()
            self.assertAlmostEqual(runs[0][0], 45.15)
            for a, b in zip(runs, runs[1:]):
                self.assertAlmostEqual(a[1], b[0])
            self.assertEqual(runs[-1][1], bend[0]["lowerEdge"][0][1])
            track = next(ground["plan"] for ground in courts if ground["kind"] == "track")
            cx, cy, width, _, bearing = track
            angle = math.radians(bearing)
            for stand in stands:
                # Both ends of the front row must clear the track's west straight.
                x, y = stand["lower"]
                for end in (y - stand["width"] / 2, y + stand["width"] / 2):
                    across = (x - cx) * math.cos(angle) + (end - cy) * math.sin(angle)
                    self.assertLess(across, -width / 2 - 1)
            entry = next(t for t in site["terraces"] if t["id"] == "literature-entry")
            a, b = entry["outline"][:2]
            threshold = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2]
            stair = next(s for s in site["stairs"] if math.dist(s["upper"], threshold) < 0.01)
            self.assertEqual(stair["steps"], 7)
            self.assertEqual(stair["top"], entry["height"])
            self.assertGreater(platform["height"], max(turf) + 3)
            west_access = next(stairs for stairs in site["stairs"] if stairs["top"] == platform["height"] and stairs["lower"][0] < -130)
            self.assertLess(west_access["lower"][0], west_access["upper"][0])
            self.assertEqual(west_access["lower"][1], west_access["upper"][1])
            hall = by_source["b-local-badminton-hall"]
            volumes = hall["model"]["volumes"]
            lower = next(volume for volume in volumes if isinstance(volume.get("walkableTop"), list))
            scale = hall["height"] / max(volume["top"] for volume in volumes)
            self.assertAlmostEqual(hall["base"] + lower["top"] * scale, platform["height"])
            upper = next(volume for volume in volumes if volume.get("bottom") == lower["top"])
            self.assertLess(min(p[0] for p in lower["ring"]), min(p[0] for p in upper["ring"]))
            hall_south = min(point[1] for point in lower["ring"])
            self.assertTrue(all(volume["box"][1] >= hall_south for volume in volumes if "box" in volume))
            equipment = [f for f in scene["fixtures"] if -120 < f["at"][0] < -63
                         and -65 < f["at"][1] < hall_south
                         and f["kind"] in ("parallel-bars", "fitness-bars", "sit-up-bench")]
            self.assertEqual({f["kind"] for f in equipment}, {"parallel-bars", "fitness-bars", "sit-up-bench"})
            self.assertTrue(all(f["at"][1] < -25 for f in equipment))
            self.assertGreater(max(f["at"][1] for f in equipment) - min(f["at"][1] for f in equipment), 10)
            hill_levels = [sample_height(scene["terrain"], -126, north) for north in (193, 218, 250, 290)]
            self.assertTrue(all(a + 2 < b for a, b in zip(hill_levels, hill_levels[1:])))
            streets = scene["streets"]
            self.assertTrue({"osm:way/658166237", "osm:way/658166238"} <= set(streets["coveredRoads"]))
            paving = [closed_ring(map(tuple, surface["outline"])) for surface in streets["surfaces"]
                      if surface["material"] in ("stone", "mosaic")]
            for south, north in [((199.4, -431), (198.45, -393)), ((198.45, -393), (197.8, -370)),
                                 ((197.8, -370), (196.0, -319)), ((196.0, -319), (195.8, -307))]:
                for i in range(101):
                    point = tuple(a + (b - a) * i / 100 for a, b in zip(south, north))
                    self.assertTrue(any(contains(point, outline) for outline in paving), point)
            avenue = next(road for road in scene["roads"] if road["id"] == "south-gate-avenue")
            self.assertTrue(streets["roads"][avenue["id"]]["fourLanes"])
            outside = next(road for road in scene["roads"] if road["id"] == "osm:way/528931777")
            self.assertEqual(avenue["points"][0], outside["points"][0])
            screens = [rail["points"] for rail in site["railings"]
                       if rail.get("courtScreen") and rail["points"][0][0] > 390]
            # The two shared fences divide all three playing surfaces.
            for northing in (-383, -346):
                self.assertEqual(sum(abs((a[1] + b[1]) / 2 - northing) < 1 and abs(a[0] - b[0]) > 68
                                     for points in screens for a, b in zip(points, points[1:])), 1)
            bridge = next(t for t in site["terraces"] if t["id"] == "east-channel-footbridge")
            channel = next(land for land in scene["land"] if land.get("channelDepth"))
            mid = [sum(p[i] for p in bridge["outline"]) / 4 for i in (0, 1)]
            self.assertTrue(bridge["overWater"] and bridge["slab"] > 0)
            self.assertTrue(any(contains(mid, polygon[0]) for polygon in channel["polygons"]))
            compound = by_source["osm:way/288426855"]
            self.assertTrue(any(contains([583, -318.2], p[0]) for p in compound["polygons"]))
            self.assertFalse(any(contains([583, -337], p[0]) for p in compound["polygons"]))
            self.assertTrue(any(f["kind"] == "figure" and math.dist(f["at"], [451, -546]) < 2
                                for f in scene["fixtures"]))
            self.assertFalse(any(f["kind"] == "granite" and math.dist(f["at"], [343.32, -546.5]) < 1
                                 for f in scene["fixtures"]))
            self.assertTrue(any(rail.get("courtScreen") and rail["points"][0][0] < -180
                                for rail in site["railings"]))
            waterfront = next(terrace for terrace in site["terraces"] if terrace.get("overWater"))
            self.assertGreater(waterfront["height"], scene["waterLevels"]["osm:way/110497597"])
            plaza_steps = [flight for flight in site["stairs"] if "lowerEdge" in flight
                           and "upperEdge" not in flight and flight["lower"][1] > -205]
            self.assertEqual(len(plaza_steps), 2)
            self.assertEqual(plaza_steps[0]["top"], plaza_steps[1]["bottom"])
            self.assertTrue(all(len(flight["lowerEdge"]) > 4 for flight in plaza_steps))
            roofs = by_source["osm:way/228341941"]["model"]["volumes"]
            self.assertEqual(sum("roofRise" in volume for volume in roofs), 1)
            wentian = by_source["osm:way/286743100"]["model"]["volumes"]
            beds = [(bed, closed_ring(map(tuple, volume["ring"])))
                    for volume in wentian for bed in volume.get("roofBeds", [])]
            self.assertEqual(len(beds), 16)
            self.assertTrue(all(contains(point, outline) for bed, outline in beds for point in bed))
            courts = {terrace["id"]: terrace for terrace in site["terraces"]}
            wall_edges = {frozenset((tuple(start), tuple(end)))
                          for building in buildings for ring, *_ in building["polygons"]
                          for start, end in zip(ring, ring[1:])}
            def edge_key(a, b):
                return frozenset((tuple(a), tuple(b)))

            # A second cut or a landing can share a boundary with a lower passage.
            landing_edges = {}
            for terrace in courts.values():
                outline = terrace["outline"]
                for i, (a, b) in enumerate(zip(outline, outline[1:] + outline[:1])):
                    key = edge_key(a, b)
                    if i in terrace.get("cut", {}).get("retainedEdges", []):
                        wall_edges.add(key)
                    if not terrace.get("slab") and not terrace.get("cut"):
                        landing_edges[key] = terrace["height"]
            for terrace in courts.values():
                outline = terrace["outline"]
                cut = terrace.get("cut", {})
                retained = cut.get("retainedEdges", [])
                self.assertTrue(all(0 <= k < len(outline) for k in retained))
                for edge, (a, b) in enumerate(zip(outline, outline[1:] + outline[:1])):
                    samples = max(1, round(max(abs(a[0]-b[0]), abs(a[1]-b[1]))))
                    for i in range(samples):
                        x, y = (u + (v-u)*i/samples for u, v in zip(a, b))
                        surface = terrace["height"] + cut.get("northSlope", 0) * (y - outline[0][1])
                        terrain = sample_height(scene["terrain"], x, y)
                        if edge in retained:
                            # At an excavated boundary the clipped terrain ends at the
                            # outside of the wall. Its cap must stand above the passage.
                            rim = cut.get("rimHeight", terrain + 1.12)
                            self.assertGreater(rim, surface, terrace["id"])
                            self.assertGreater(rim, terrain, terrace["id"])
                        elif cut and terrain > surface+.01:
                            key = edge_key(a, b)
                            if key not in wall_edges:
                                self.assertIn(key, landing_edges, terrace["id"])
                                self.assertGreaterEqual(landing_edges[key], terrain, terrace["id"])
                        else:
                            self.assertLessEqual(terrain, surface+.01, terrace["id"])
            self.assertLess(courts["xuesi-court-stair-turn"]["height"],courts["xuesi-court-landing"]["height"])
            self.assertLess(courts["wentian-lower-court"]["height"],courts["wentian-upper-court"]["height"])
            self.assertTrue(any(road["id"] == "haiyang-campus-road" for road in scene["roads"]))
            self.assertTrue(any(volume.get("hemisphericalRoof")
                                for volume in by_source["osm:way/431877035"]["model"]["volumes"]))
            for steps in (flight for flight in site["stairs"] if flight.get("stoneSides")):
                self.assertGreater(steps["top"] - steps["bottom"], .5)
                for i in range(steps["steps"]):
                    progress = (i + .5) / steps["steps"]
                    point = [a + (b - a) * progress for a, b in zip(steps["lower"], steps["upper"])]
                    tread = steps["bottom"] + (steps["top"] - steps["bottom"]) * (i + 1) / steps["steps"]
                    self.assertLess(sample_height(scene["terrain"], *point), tread)
            self.assertTrue(by_source["osm:way/424022835"]["campus"])
            self.assertEqual(by_source["osm:way/424022835"]["entrances"], [])
            self.assertTrue({"track", "football", "tennis", "basketball"}.issubset(
                ground["kind"] for ground in scene["sportsGrounds"]
            ))
            self.assertTrue(by_source["osm:way/228341941"]["model"]["passages"])
            self.assertTrue(by_source["osm:way/286755081"]["model"]["review"])
            applied = {item["sourceId"]: item["height"] for item in buildings if item["heightSource"] == "3d_globfp"}
            self.assertEqual(applied, {
                "osm:way/221407446": 17, "osm:way/228342695": 17,
                "osm:way/286742960": 14, "osm:way/286743112": 22,
            })
            for building in buildings:
                for polygon in building["polygons"]:
                    for ring in polygon:
                        self.assertEqual(ring[0], ring[-1])
