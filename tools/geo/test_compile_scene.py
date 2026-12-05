import json
from pathlib import Path
import subprocess
import sys
from tempfile import TemporaryDirectory
import unittest

from compile_scene import building_height
from geometry import area_and_center, closed_ring, oriented_ring, osm_polygons, signed_twice_area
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
        self.assertEqual(sample_height(terrain, 1, 1), 9)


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
            self.assertEqual((quality["buildings"], quality["inCampus"], quality["ownershipMatches"]), (628, 99, 25))
            self.assertEqual(len(quality["repairedElevations"]), 5)
            self.assertEqual(quality["missingGeometry"], [])
            scene = json.loads((left / "scene.json").read_bytes())
            buildings = scene["buildings"]
            self.assertEqual(quality["buildingNotes"], 27)
            by_source = {building["sourceId"]: building for building in buildings}
            self.assertEqual(by_source["osm:way/970258576"]["name"], "南辰楼")
            self.assertIn("临时图书馆", by_source["osm:way/286755081"]["aliases"])
            self.assertEqual(by_source["osm:way/286742960"]["name"], "风雨操场")
            self.assertNotIn("风雨操场", by_source["osm:way/426074847"].get("aliases", []))
            self.assertEqual(quality["campusHeightSources"], {
                "3d_globfp": 4, "estimate": 59, "osm_levels": 2, "photo_estimate": 34,
            })
            self.assertEqual(sum(building.get("checked", False) for building in buildings), 57)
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
            self.assertEqual(by_source["b-local-gymnasium"]["name"], "体育馆")
            self.assertEqual(by_source["b-local-badminton-hall"]["name"], "羽毛球馆")
            self.assertEqual(len([ground for ground in scene["sportsGrounds"]
                                  if ground.get("buildingId") == "b-local-badminton-hall"]), 8)
            self.assertTrue(any(ground["id"] == "outdoor-badminton-small-lines" for ground in scene["sportsGrounds"]))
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
