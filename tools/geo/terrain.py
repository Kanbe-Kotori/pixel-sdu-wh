"""Clean elevation once so the scene and object placement share one source."""

from math import cos, hypot, radians, sin
from statistics import median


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
    a = values[j * width + i] * (1 - fx) + values[j * width + i + 1] * fx
    b = values[(j + 1) * width + i] * (1 - fx) + values[(j + 1) * width + i + 1] * fx
    return a * (1 - fy) + b * fy


def grade_sports_terrain(terrain, grades):
    """Level each playing surface locally and blend into the surrounding DEM."""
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
                along, across = abs(u * c + v * s), abs(v * c - u * s)
                distance = hypot(max(0, along - width / 2), max(0, across - length / 2))
                weight = max(0, 1 - distance / transition)
                if weight:
                    index = row * columns + col
                    weight = weight * weight * (3 - 2 * weight)
                    heights[index] = round(heights[index] * (1 - weight) + target * weight, 2)
    return {**terrain, "heights": heights}
