"""WGS84 local projection and OSM polygon handling."""

from math import cos, radians, sin, sqrt


def ecef(longitude, latitude):
    lon, lat = radians(longitude), radians(latitude)
    radius = 6378137 / sqrt(1 - 0.0066943799901413165 * sin(lat) ** 2)
    return (
        radius * cos(lat) * cos(lon),
        radius * cos(lat) * sin(lon),
        radius * (1 - 0.0066943799901413165) * sin(lat),
    )


def local_projection(origin):
    lon, lat = map(radians, origin)
    x0, y0, z0 = ecef(*origin)

    def project(longitude, latitude):
        x, y, z = ecef(longitude, latitude)
        dx, dy, dz = x - x0, y - y0, z - z0
        east = -sin(lon) * dx + cos(lon) * dy
        north = -sin(lat) * (cos(lon) * dx + sin(lon) * dy) + cos(lat) * dz
        return [round(east, 2), round(north, 2)]

    return project


def osm_coordinates(geometry):
    return [(point["lon"], point["lat"]) for point in geometry or []]


def closed_ring(points):
    ring = []
    for point in points:
        if not ring or point != ring[-1]:
            ring.append(point)
    if len(set(ring)) < 3:
        return []
    if ring[0] != ring[-1]:
        ring.append(ring[0])
    return ring


def edges(ring):
    return zip(ring, ring[1:])


def signed_twice_area(ring):
    x0, y0 = ring[0]
    return sum(
        (a[0] - x0) * (b[1] - y0) - (b[0] - x0) * (a[1] - y0)
        for a, b in edges(ring)
    )


def oriented_ring(ring, outer):
    return ring if (signed_twice_area(ring) > 0) == outer else ring[::-1]


def contains(point, ring):
    x, y = point
    inside = False
    for (ax, ay), (bx, by) in edges(ring):
        if (ay > y) != (by > y) and x < (bx - ax) * (y - ay) / (by - ay) + ax:
            inside = not inside
    return inside


def area_and_center(ring):
    area = x_sum = y_sum = 0
    for (ax, ay), (bx, by) in edges(ring):
        cross = ax * by - bx * ay
        area += cross
        x_sum += (ax + bx) * cross
        y_sum += (ay + by) * cross
    if abs(area) < 0.0001:
        return 0, list(ring[0])
    return abs(area / 2), [round(x_sum / (3 * area), 2), round(y_sum / (3 * area), 2)]


def joined_rings(parts):
    remaining = [part.copy() for part in parts if len(part) > 1]
    rings = []
    while remaining:
        chain = remaining.pop(0)
        while chain[-1] != chain[0]:
            for index, other in enumerate(remaining):
                if chain[-1] == other[0]:
                    continuation = other
                elif chain[-1] == other[-1]:
                    continuation = other[::-1]
                else:
                    continue
                chain.extend(continuation[1:])
                remaining.pop(index)
                break
            else:
                break
        if chain[-1] == chain[0] and (ring := closed_ring(chain)):
            rings.append(ring)
    return rings


def osm_polygons(feature, way_geometry):
    if feature["type"] == "way":
        ring = closed_ring(osm_coordinates(feature.get("geometry")))
        return [[ring]] if ring else []

    members = feature.get("members", [])
    outer = joined_rings([
        osm_coordinates(member.get("geometry") or way_geometry.get(member["ref"]))
        for member in members if member["type"] == "way" and member.get("role", "") in ("", "outer")
    ])
    inner = joined_rings([
        osm_coordinates(member.get("geometry") or way_geometry.get(member["ref"]))
        for member in members if member["type"] == "way" and member.get("role") == "inner"
    ])
    polygons = [[ring] for ring in outer]
    for hole in inner:
        candidates = [polygon for polygon in polygons if contains(hole[0], polygon[0])]
        if candidates:
            min(candidates, key=lambda polygon: abs(signed_twice_area(polygon[0]))).append(hole)
    return polygons
