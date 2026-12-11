"""Clean elevation once so the scene and object placement share one source."""

from math import cos, hypot, radians, sin
from statistics import median
from geometry import contains, edges


def clean_terrain(source, project):
    grid = source["z"]
    normalized = [[value if -50 <= value <= 400 else None for value in row] for row in grid]
    rows, columns = len(grid), len(grid[0])
    valid_values = [value for row in normalized for value in row if value is not None]
    if not valid_values or any(len(row) != columns for row in grid) or min(rows, columns) < 2:
        raise ValueError("Expected a rectangular height grid with valid samples")
    repaired = []
    result = []
    for row, values in enumerate(normalized):
        line = []
        for column, value in enumerate(values):
            if value is None:
                adjacent = [
                    normalized[y][x]
                    for y in range(max(0, row - 1), min(row + 2, rows))
                    for x in range(max(0, column - 1), min(column + 2, columns))
                    if normalized[y][x] is not None
                ]
                value = median(adjacent or valid_values)
                repaired.append({"row": row, "column": column, "original": grid[row][column], "replacement": value})
            line.append(round(value, 1))
        result.extend(line)
    west, south, east, north = source["meta"]["bbox"]
    x0, y0 = project(west, south)
    x1, y1 = project(east, north)
    return {"size": [columns, rows], "bounds": [x0, y0, x1, y1], "heights": result}, repaired


def sample_height(terrain, x, y):
    width, height = terrain["size"]
    west, south, east, north = terrain["bounds"]
    col = max(0, min(width - 1, (x - west) / (east - west) * (width - 1)))
    row = max(0, min(height - 1, (north - y) / (north - south) * (height - 1)))
    i, j = min(int(col), width - 2), min(int(row), height - 2)
    fx, fy = col - i, row - j
    values = terrain["heights"]
    a, b = values[j * width + i: j * width + i + 2]
    d, c = values[(j + 1) * width + i: (j + 1) * width + i + 2]
    if fx >= fy:
        return a + (b - a) * fx + (c - b) * fy
    return a + (c - d) * fx + (d - a) * fy


def subdivide_terrain(terrain):
    """Insert midpoints on the existing mesh before applying local grading."""
    columns, rows = terrain["size"]
    width, height = columns * 2 - 1, rows * 2 - 1
    west, south, east, north = terrain["bounds"]
    dx, dy = (east - west) / (width - 1), (north - south) / (height - 1)
    original = terrain["heights"]

    def midpoint(row, col):
        if row % 2 == 0 and col % 2 == 0:
            return original[row // 2 * columns + col // 2]
        # The inserted points interpolate a coarse DEM. Keep them to 20 cm so the scene stays within budget.
        return round(sample_height(terrain, west + col * dx, north - row * dy) * 5) / 5

    heights = [midpoint(row, col) for row in range(height) for col in range(width)]
    return {**terrain, "size": [width, height], "heights": heights}


def grade_sports_terrain(terrain, grades, *, cut_only=False):
    """Grade each footprint to a plane and blend its edges into the surrounding DEM."""
    columns, rows = terrain["size"]
    west, south, east, north = terrain["bounds"]
    dx, dy = (east - west) / (columns - 1), (north - south) / (rows - 1)
    heights = terrain["heights"].copy()
    for grade in grades:
        x, y, width, length, bearing = grade["plan"]
        target, transition = grade["height"], grade["blend"]
        angle = radians(bearing)
        c, s = cos(angle), sin(angle)
        reach = hypot(width, length) / 2 + transition
        for row in range(max(0, int((north - y - reach) / dy)),
                         min(rows, int((north - y + reach) / dy) + 1)):
            v = north - row * dy - y
            for col in range(max(0, int((x - reach - west) / dx)),
                             min(columns, int((x + reach - west) / dx) + 1)):
                u = west + col * dx - x
                along, across = u * c + v * s, abs(v * c - u * s)
                distance = hypot(max(0, abs(along) - width / 2), max(0, across - length / 2))
                weight = max(0, 1 - distance / transition)
                if weight:
                    index = row * columns + col
                    weight = weight * weight * (3 - 2 * weight)
                    plane = target + grade.get("slope", 0) * along
                    if not cut_only or heights[index] > plane:
                        heights[index] = round(heights[index] * (1 - weight) + plane * weight, 2)
    return {**terrain, "heights": heights}


def distance_to_segments(point, segments):
    x, y = point
    distance = float('inf')
    for (ax, ay), (bx, by) in segments:
        dx, dy = bx - ax, by - ay
        fraction = min(1, max(0, ((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy or 1)))
        distance = min(distance, hypot(x - ax - dx * fraction, y - ay - dy * fraction))
    return distance


def cut_terrain(terrain, points, level, blend, *, closed=False, clearance=0):
    columns, rows = terrain['size']
    west, south, east, north = terrain['bounds']
    dx, dy = (east - west) / (columns - 1), (north - south) / (rows - 1)
    heights = terrain['heights'].copy()
    xs, ys = zip(*points)
    margin = blend + clearance
    segments = list(edges(points))
    for row in range(max(0, int((north - max(ys) - margin) / dy)), min(rows, int((north - min(ys) + margin) / dy) + 1)):
        for col in range(max(0, int((min(xs) - west - margin) / dx)), min(columns, int((max(xs) - west + margin) / dx) + 1)):
            index = row * columns + col
            if heights[index] <= level:
                continue
            point = (west + col * dx, north - row * dy)
            distance = 0 if closed and contains(point, points) else distance_to_segments(point, segments)
            weight = max(0, min(1, 1 - (distance - clearance) / blend))
            if weight:
                heights[index] = round(heights[index] + (level - heights[index]) * weight * weight * (3 - 2 * weight), 2)
    return {**terrain, 'heights': heights}


def grade_avenue(terrain, south, north, half_width):
    """Preserve the longitudinal profile and give the pavement a shallow crown."""
    cols, rows = terrain['size']
    west, bottom, east, top = terrain['bounds']
    sx, sy = south
    dx, dy = north[0] - sx, north[1] - sy
    length = hypot(dx, dy)
    step_x, step_y = (east - west) / (cols - 1), (top - bottom) / (rows - 1)
    radius = half_width + 3
    heights = terrain['heights'].copy()
    for row in range(max(0, int((top - north[1] - radius) / step_y)), min(rows, int((top - sy + radius) / step_y) + 1)):
        for col in range(max(0, int((min(sx, north[0]) - radius - west) / step_x)), min(cols, int((max(sx, north[0]) + radius - west) / step_x) + 1)):
            u, v = west + col * step_x - sx, top - row * step_y - sy
            along, across = (u * dx + v * dy) / length, abs(u * dy - v * dx) / length
            weight = max(0, min(1, (radius - across) / 3, along / 9, (length - along) / 9))
            if weight:
                center = sample_height(terrain, sx + along / length * dx, sy + along / length * dy)
                index = row * cols + col
                heights[index] = round(heights[index] + (center - across * .012 - heights[index]) * weight, 2)
    return {**terrain, 'heights': heights}
