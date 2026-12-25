# /// script
# requires-python = ">=3.12"
# dependencies = ["numpy==2.5.5", "scipy==1.18.1", "pyproj==3.8.0", "tifffile==2026.12.12", "imagecodecs"]
# ///
"""Brands Hatch, Grand Prix layout: writes crates/track/src/brands_hatch.rs from open data.

    uv run scripts/circuit.py

The road comes from OpenStreetMap; heights and banking come from the terrain model of the Environment Agency, widths and gravel
from its map of how strongly the ground reflects a laser, in which asphalt is dark and grass is bright. The outline
of the TUMFTM database is under a licence that does not allow mixing: it is compared with, and no number of it is written.
Downloads stay in circuit-data/, and a file put there by hand is used as it is. The table is written only if everything holds that
docs/SPEC.md, section 4, demands of it.
"""

import hashlib
import io
import json
import subprocess
import sys
import urllib.error
import urllib.parse
import urllib.request
import zipfile
from pathlib import Path

import numpy as np
import tifffile
from pyproj import Transformer
from scipy.linalg import lstsq
from scipy.ndimage import map_coordinates, median_filter
from scipy.optimize import minimize

ROOT = Path(__file__).resolve().parent.parent
DATA = ROOT / "circuit-data"
TABLE = ROOT / "crates/track/src/brands_hatch.rs"

# The circuit and 25 m around it on the national grid, m.
WEST, EAST, SOUTH, NORTH = 557175, 558072, 163903, 164882
SOURCES = {
    "outline.csv": "https://raw.githubusercontent.com/TUMFTM/racetrack-database/master/tracks/BrandsHatch.csv",
    "osm.json": "https://overpass-api.de/api/interpreter?data="
    + urllib.parse.quote("[out:json][timeout:50];way(51.350,0.245,51.366,0.275)[highway=raceway];out geom;"),
    # LIDAR Composite DTM, 2022, 1 m, 48 MB: the tile of the survey page https://environment.data.gov.uk/survey that holds the circuit.
    "TQ56se.zip": "https://environment.data.gov.uk/tiles/collections/survey/lidar_composite_dtm/2022/1/TQ5560",
    # National LIDAR Programme Intensity, 2018, 1 m, 43 MB: the same tile, flown on 29 January to 7 February 2018.
    "TQ56se-intensity.zip": "https://environment.data.gov.uk/tiles/collections/survey/national_lidar_programme_intensity/2018/1/TQ5560",
}

# The Grand Prix layout among the raceways of the map, in driving order, from Brabham Straight to Clark Curve.
WAYS = [
    *[25805012, 25804653, 171570161, 25804669, 171570167, 25804846, 25804824, 25804875, 820329314, 171570164],
    *[25804935, 171570162, 4906929, 25804993, 25804999, 25805047, 171570163, 25805049, 171570165, 25805072],
    *[171570251, 171570252, 820329315, 25804641, 171570166],
]
# The lap starts at this node of the map: it stands alone in the middle of Brabham Straight.
START_LINE = 1825805774

# British National Grid without the correction grid of Ordnance Survey, which is a download of its own. What is left out moves
# the whole circuit by the same metre or two, and `register` finds that shift on the ground.
NATIONAL_GRID = (
    "+proj=tmerc +lat_0=49 +lon_0=-2 +k=0.9996012717 +x_0=400000 +y_0=-100000 +ellps=airy +units=m "
    "+towgs84=446.448,-125.157,542.06,0.1502,0.247,0.8421,-20.4894"
)

KNOTS = 391
# Steps of the drawing between two knots, 2 m each, as in `lay`.
FINE = 5
# How well a node of the map is placed, m, and how far the road may pass beside the worst of them.
NODE_ERROR = 0.3
FARTHEST = 0.75

NAMES = [
    *["Paddock Hill Bend", "Druids", "Graham Hill Bend", "Surtees", "Hawthorn Bend", "Westfield Bend", "Sheene Curve"],
    *["Stirlings Bend", "Clark Curve"],
]
DIRECTIONS = "right right left left right right right left right".split()

failed = []


def demand(what, value, low, high, digits=2):
    holds = low <= value <= high
    print(f"  {'ok  ' if holds else 'FAIL'} {what}: {value:.{digits}f}, demanded {low} to {high}")
    if not holds:
        failed.append(what)


def stop_if_failed():
    if failed:
        sys.exit(f"Nothing written, because of: {', '.join(failed)}")


def fetch(name):
    path = DATA / name
    if not path.exists():
        DATA.mkdir(exist_ok=True)
        try:
            with urllib.request.urlopen(SOURCES[name], timeout=100) as answer:
                path.write_bytes(answer.read())
        except urllib.error.URLError as error:
            # One request per run: the terrain service counts them, and asking again at once makes it refuse for longer.
            sys.exit(f"{name}: {error}. Wait a quarter of an hour, or put the file into {DATA.name}/ by hand:\n{SOURCES[name]}")
    content = path.read_bytes()
    print(f"{name}: {len(content)} bytes, SHA-256 {hashlib.sha256(content).hexdigest()}\n  {SOURCES[name]}")
    return path


# The outline.


def read_outline():
    """Nodes of the map from the start line on, m east and north of it, and the start line on the national grid."""
    data = json.loads(fetch("osm.json").read_text(encoding="utf-8"))
    print(f"  map of {data['osm3s']['timestamp_osm_base']}")
    ways = {way["id"]: way for way in data["elements"]}
    names, places = [], []
    for way, following in zip(WAYS, WAYS[1:] + WAYS[:1]):
        if ways[way]["nodes"][-1] != ways[following]["nodes"][0]:
            sys.exit(f"way {way} does not lead to way {following}")
        names += ways[way]["nodes"][:-1]
        places += [(node["lon"], node["lat"]) for node in ways[way]["geometry"][:-1]]
    grid = Transformer.from_crs("EPSG:4326", NATIONAL_GRID, always_xy=True)
    nodes = np.roll(np.stack(grid.transform(*np.array(places).T), 1), -names.index(START_LINE), 0)
    return nodes - nodes[0], nodes[0]


def to_polygon(points, corners):
    """Distance of each point from a closed line of straight pieces."""
    along = np.roll(corners, -1, 0) - corners
    apart = points[:, None] - corners
    share = np.clip((apart * along).sum(2) / (along**2).sum(1), 0, 1)
    return np.hypot(*np.moveaxis(apart - share[..., None] * along, 2, 0)).min(1)


def compare_with_reference(nodes, reference):
    """The largest distance between the two outlines, once the reference is moved and turned onto the nodes."""

    def distance(move):
        sin, cos = np.sin(move[2] / 1000), np.cos(move[2] / 1000)
        moved = reference[:, :2] @ np.array([[cos, sin], [-sin, cos]]) + move[:2]
        return max(to_polygon(moved, nodes).max(), to_polygon(nodes, moved).max())

    # Both begin at the start line. The reference is turned against the national grid by 70 mrad.
    first = [[0, 0, 70], [3, 0, 70], [0, 3, 70], [0, 0, 60]]
    return minimize(distance, first[0], method="Nelder-Mead", options={"initial_simplex": first, "maxiter": 400}).fun


# The road in plan: unknowns are the start's distance to the left of its node, the first heading, the spacing of the knots and the
# curvature at each of them, linear in between.


def total(steps):
    return np.concatenate([np.zeros_like(steps[:1]), np.cumsum(steps, 0)])


def blend(places, weights, first=0):
    """The matrix that takes one value per knot to values at places, counted in knots, of the closed lap. `first` is the knot that
    the first weight belongs to, seen from the one before the place."""
    matrix = np.zeros((len(places), KNOTS))
    for k, weight in enumerate(weights(places % 1)):
        np.add.at(matrix, (np.arange(len(places)), (places.astype(int) + first + k) % KNOTS), weight)
    return matrix


LINEAR = blend(np.arange(KNOTS * FINE + 1) / FINE, lambda t: [1 - t, t])
TURNED = total((LINEAR[:-1] + LINEAR[1:]) / 2 / FINE)
BENT = np.roll(np.eye(KNOTS), 1, 1) + np.roll(np.eye(KNOTS), -1, 1) - 2 * np.eye(KNOTS)


def draw(road):
    """x, y, heading and curvature every 2 m, by the formula of `draw` in circuit.rs."""
    side, start, spacing = road[:3]
    step = spacing / FINE
    kappa = LINEAR @ road[3:]
    heading = start + spacing * (TURNED @ road[3:])
    middle = heading[:-1] + step * (3 * kappa[:-1] + kappa[1:]) / 8
    x, y = [total(step / 6 * (f(heading[:-1]) + 4 * f(middle) + f(heading[1:]))) for f in (np.cos, np.sin)]
    return x - side * np.sin(start), y + side * np.cos(start), heading, kappa


def slopes(road, x, y, heading):
    """How x, y and heading change with each unknown. Good to a thousandth, which is enough to find the way."""
    side, start, spacing = road[:3]
    nothing = np.zeros((len(x), 1))
    turned = np.hstack([nothing, nothing + 1, (TURNED @ road[3:])[:, None], spacing * TURNED])
    moved = []
    for normal, place, first in (
        (-np.sin(heading), x, [-np.sin(start), -side * np.cos(start)]),
        (np.cos(heading), y, [np.cos(start), -side * np.sin(start)]),
    ):
        share = normal[:, None] * turned
        change = spacing / FINE * total((share[:-1] + share[1:]) / 2)
        change[:, :2] += first
        change[:, 2] += (place - place[0]) / spacing
        moved.append(change)
    return *moved, turned


def beside(nodes, x, y, heading, kappa):
    """The nearest place of the drawing for each node, and how far to the left of the road the node lies."""
    near = np.hypot(nodes[:, :1] - x[:-1], nodes[:, 1:] - y[:-1]).argmin(1)
    east, north = nodes[:, 0] - x[near], nodes[:, 1] - y[near]
    sin, cos = np.sin(heading[near]), np.cos(heading[near])
    return near, north * cos - east * sin - kappa[near] * (east * cos + north * sin) ** 2 / 2


def gap(x, y, heading):
    return np.array([x[-1] - x[0], y[-1] - y[0], heading[-1] - heading[0] + 2 * np.pi])


def relax(road, nodes, stiffness, trust):
    """The road that gives least of: squared distance from the nodes, plus stiffness times squared change of its bending."""
    scale = np.r_[1, 1e-2, 1e-2, np.full(KNOTS, 1e-3)]
    stiff, pull = np.sqrt(stiffness), trust / NODE_ERROR
    for _ in range(40):
        x, y, heading, kappa = draw(road)
        by_x, by_y, by_heading = slopes(road, x, y, heading)
        near, off = beside(nodes, x, y, heading, kappa)
        sin, cos = np.sin(heading[near])[:, None], np.cos(heading[near])[:, None]
        closing = np.stack([by[-1] - by[0] for by in (by_x, by_y, by_heading)])
        equations = np.vstack(
            [(by_x[near] * sin - by_y[near] * cos) * pull[:, None], np.hstack([np.zeros((KNOTS, 3)), stiff * BENT]), 1e4 * closing]
        )
        missing = np.r_[off * pull, stiff * (BENT @ road[3:]), 1e4 * gap(x, y, heading)]
        change = scale * lstsq(equations * scale, -missing, lapack_driver="gelsy")[0]
        road = road + change
        if np.abs(change[3:]).max() < 1e-7:
            break
    return road


def smoothest(nodes):
    """The stiffest road that keeps the nodes within `NODE_ERROR` on average and none beyond `FARTHEST`.

    A single stiffness for all would let the few worst drawn nodes decide how much of the noise of the others
    gets into the road. They get more pull instead."""
    piece = np.roll(nodes, -1, 0) - nodes
    long = np.hypot(*piece.T)
    length, middle = long.sum(), np.cumsum(long) - long / 2
    course = np.unwrap(np.arctan2(piece[:, 1], piece[:, 0]))
    spacing = length / KNOTS
    heading = np.interp(
        np.arange(KNOTS + 1) * spacing,
        np.r_[middle[-1] - length, middle, middle[0] + length],
        np.r_[course[-1] + 2 * np.pi, course, course[0] - 2 * np.pi],
    )
    bend = np.diff(heading) / spacing
    road = np.r_[0, heading[0], spacing, (bend + np.roll(bend, 1)) / 2]

    for power in range(26, 0, -1):
        trust = np.ones(len(nodes))
        for _ in range(25):
            road = relax(road, nodes, 2.0**power, trust)
            off = np.abs(beside(nodes, *draw(road))[1])
            mean = np.sqrt((off**2).mean())
            if mean > NODE_ERROR or off.max() <= FARTHEST:
                break
            # Aims a little inside the limit, or it would only ever be approached.
            trust *= np.maximum(1, off / (0.98 * FARTHEST))
        if mean <= NODE_ERROR and off.max() <= FARTHEST:
            print(f"  stiffness 2^{power}: nodes {mean:.2f} m beside the road on average, {(trust > 1).sum()} of them with more pull")
            return close(road)
    sys.exit("no road passes the nodes closely enough")


def close(road):
    """Joins the ends exactly, by the smallest correction of the curvatures."""
    for _ in range(5):
        x, y, heading, _ = draw(road)
        by = np.stack([by[-1, 3:] - by[0, 3:] for by in slopes(road, x, y, heading)])
        road = road - np.r_[0, 0, 0, np.linalg.pinv(by) @ gap(x, y, heading)]
    return road


def find_bends(road):
    """[from, to, 'left' or 'right'] of every bend: stretches tighter than 250 m and longer than 25 m, joined across a gap of up
    to 70 m, since Westfield Bend and Sheene Curve have a straighter middle, and dropped if they turn by less than 20 degrees."""
    spacing = road[2]
    kappa = blend(np.arange(KNOTS * 100) / 100, lambda t: [1 - t, t]) @ road[3:]
    metre = spacing / 100
    turn = np.sign(kappa) * (np.abs(kappa) > 1 / 250)
    edges = np.flatnonzero(np.diff(turn, prepend=0, append=0))
    bends = []
    for begin, end in zip(edges, edges[1:]):
        if turn[begin] == 0 or (end - begin) * metre <= 25:
            continue
        side = "left" if turn[begin] > 0 else "right"
        if bends and bends[-1][2] == side and begin * metre - bends[-1][1] < 70:
            bends[-1][1] = end * metre
        else:
            bends.append([begin * metre, end * metre, side])
    turned = lambda bend: np.degrees(abs(kappa[int(bend[0] / metre) : int(bend[1] / metre)].sum() * metre))
    return [bend for bend in bends if turned(bend) >= 20]


# The ground.


class Ground:
    def __init__(self, path, start):
        """Cells of 1 m, cut out of the official tile, which is 5 km wide."""
        with zipfile.ZipFile(path) as tile:
            grid = next(name for name in tile.namelist() if name.endswith(".tif"))
            content = io.BytesIO(tile.read(grid))
        with tifffile.TiffFile(content) as file:
            west, north = [int(place) for place in file.pages[0].tags["ModelTiepointTag"].value[3:5]]
            self.cells = file.pages[0].asarray()[north - NORTH : north - SOUTH, WEST - west : EAST - west].astype(float)
        # Holes are marked by a number that no height in England and no reflection has.
        self.cells[self.cells < -100] = np.nan
        self.start = start

    def at(self, east, north):
        """Value at places east and north of the start line. That of a cell belongs to its middle."""
        down, right = NORTH - north - self.start[1] - 0.5, east + self.start[0] - WEST - 0.5
        return map_coordinates(self.cells, [down, right], order=1, cval=np.nan)

    def across(self, road, places, offsets, shift=(0, 0)):
        """Values at offsets to the left of the road, one row for each place."""
        x, y, heading, _ = [np.interp(places / road[2] * FINE, np.arange(KNOTS * FINE + 1), values) for values in draw(road)]
        east = x[:, None] - offsets * np.sin(heading)[:, None] + shift[0]
        north = y[:, None] + offsets * np.cos(heading)[:, None] + shift[1]
        return self.at(east, north)


INNER = np.arange(-3.0, 4.0)


def plane(heights):
    """Height in the middle, slope to the left and what is left over, of rows of heights at INNER."""
    middle = heights.mean(1)
    slope = (heights - middle[:, None]) @ INNER / (INNER @ INNER)
    return middle, slope, np.sqrt(((heights - middle[:, None] - slope[:, None] * INNER) ** 2).mean(1))


def register(terrain, road, places):
    """The shift that puts the road where the ground is flat across it. Its verges are not."""
    steps = np.arange(-5, 5.5, 0.5)
    rough = np.array([[np.nanmedian(plane(terrain.across(road, places, INNER, (e, n)))[2]) for e in steps] for n in steps])
    row, column = np.unravel_index(rough.argmin(), rough.shape)
    print(f"  shifted by {steps[column]} m east, {steps[row]} m north: {rough.min() * 1000:.1f} mm of roughness, {rough[10, 10] * 1000:.1f} without")
    return steps[column], steps[row]


STEP = 0.25


def edge(profile, asphalt):
    """Where the ground turns from dark to bright: half way between the asphalt and what lies within two metres behind it."""
    first = int(2.5 / STEP)
    beyond = np.flatnonzero(profile[first:] > 1.6 * asphalt)
    if not len(beyond):
        return np.nan
    begin = first + beyond[0]
    half = (asphalt + profile[begin : begin + int(2 / STEP) + 1].max()) / 2
    end = begin + np.flatnonzero(profile[begin:] >= half)[0]
    return STEP * (end - 1 + (half - profile[end - 1]) / (profile[end] - profile[end - 1]))


def measure_widths(light, road, places, shift):
    """Left and right half of the road every 5 m, nan where no edge shows."""
    count = len(places) // 5
    # Five neighbouring cuts together: a single one carries the noise of the laser, and marks painted on the road.
    cuts = lambda offsets: np.median(light.across(road, places[: count * 5], offsets, shift).reshape(count, 5, -1), 1)
    asphalt = np.median(cuts(np.arange(-2.5, 3, 0.5)), 1)
    offsets = np.arange(0, 15 + STEP, STEP)
    widths = [[edge(*cut) for cut in zip(cuts(side * offsets), asphalt)] for side in (1, -1)]
    return places[: count * 5].reshape(count, 5).mean(1), np.array(widths)


def find_gravel(light, road, bends, shift, cuts, widths):
    """Whether the outside of each bend's second half, 7 m beyond the edge, is brighter than asphalt, 50, and darker than grass, 400."""
    found = []
    for name, (begin, end, side) in zip(NAMES, bends):
        here = (cuts > (begin + end) / 2) & (cuts < end)
        outside = 1 if side == "right" else -1
        halves = widths[0 if side == "right" else 1]
        beyond = [light.across(road, np.array([s]), np.array([outside * (half + 7)]), shift)[0, 0] for s, half in zip(cuts[here], halves[here])]
        level = np.nanmedian(beyond)
        found.append(100 < level < 300)
        print(f"       {name}: brightness {level:.0f} on the outside, {'gravel' if found[-1] else 'no gravel'}")
    return found


def spline(t):
    """Weights of the four control points of a uniform cubic B-spline, as in survey.rs."""
    return [(1 - t) ** 3 / 6, (3 * t**3 - 6 * t**2 + 4) / 6, (-3 * t**3 + 3 * t**2 + 3 * t + 1) / 6, t**3 / 6]


def control_points(road, places, values, stiffness):
    """The closed spline nearest to the values, stiffer the larger the number."""
    matrix = blend(places / road[2], spline, -1)
    return np.linalg.solve(matrix.T @ matrix + stiffness * BENT.T @ BENT, matrix.T @ values), matrix


# Together.


def write(road, columns, bends, gravel):
    knots = "".join(
        f"[{kappa:.15f}, {z:.4f}, {bank:.5f}, {left:.2f}, {right:.2f}],\n" for kappa, z, bank, left, right in zip(road[3:], *columns)
    )
    rows = "".join(
        f"// {name}.\nBend {{ start: {begin:.1f}, arc: [{begin:.1f}, {end:.1f}], end: {end:.1f}, "
        f"left: {str(side == 'left').lower()}, gravel: {str(bed).lower()} }},\n"
        for name, (begin, end, side), bed in zip(NAMES, bends, gravel)
    )
    TABLE.write_text(
        f"""//! Written by scripts/circuit.py. Do not edit.
//!
//! Contains OpenStreetMap data, © OpenStreetMap contributors, ODbL 1.0. Heights, banking, widths and gravel from laser surveys,
//! © Environment Agency copyright and/or database right 2022, Open Government Licence v3.0.
//! This table is offered under the Open Database License 1.0, https://opendatacommons.org/licenses/odbl/1-0/.

use crate::circuit::Bend;

/// First heading, radians to the north of east.
pub(crate) const HEADING: f64 = {float(road[1])!r};
/// Metres between two knots.
pub(crate) const SPACING: f64 = {float(road[2])!r};

/// Curvature 1/m, linear between the knots; then control points of cubic B-splines: height m, banking rad, half widths to the
/// left and to the right m.
#[allow(clippy::approx_constant)] // Half a road may be 3.14 m wide.
pub(crate) const KNOTS: [[f64; 5]; {KNOTS}] = [
{knots}];

pub(crate) const BENDS: [Bend; {len(bends)}] = [
{rows}];
""",
        encoding="utf-8",
        newline="\n",
    )
    subprocess.run(["rustfmt", "--edition", "2024", str(TABLE)], check=True)


def check_plan(road, nodes):
    x, y, heading, kappa = draw(road)
    length = road[2] * KNOTS
    demand("length, m", length, 3896, 3936)
    demand("largest distance from the nodes of the map, m", np.abs(beside(nodes, x, y, heading, kappa)[1]).max(), 0, FARTHEST, 3)
    demand("gap at the end, mm", np.hypot(*gap(x, y, heading)[:2]) * 1e3, 0, 1e-3, 9)
    demand("gap of the heading, nrad", abs(gap(x, y, heading)[2]) * 1e9, 0, 1, 6)
    demand("tightest radius, m", 1 / np.abs(kappa).max(), 18, 60)
    s = np.arange(KNOTS * FINE) * road[2] / FINE
    along = np.abs(s[:, None] - s)
    unrelated = np.minimum(along, length - along) > 150
    demand("nearest unrelated sections, m", np.hypot(x[:-1, None] - x[:-1], y[:-1, None] - y[:-1])[unrelated].min(), 64, 200)
    bends = find_bends(road)
    for name, (begin, end, side) in zip(NAMES, bends):
        print(f"       {begin:6.1f} {end:6.1f} {side:5}  {name}")
    demand("nine corners in the right order", [side for *_, side in bends] == DIRECTIONS, 1, 1, 0)
    return bends


def main():
    nodes, start = read_outline()
    reference = np.loadtxt(fetch("outline.csv"), delimiter=",")
    demand("largest distance from the reference outline, m", compare_with_reference(nodes, reference), 0, 3)
    road = smoothest(nodes)
    # As written: fifteen decimals.
    road[3:] = np.round(road[3:], 15)
    bends = check_plan(road, nodes)
    stop_if_failed()

    terrain = Ground(fetch("TQ56se.zip"), start)
    length = road[2] * KNOTS
    places = np.arange(0, length, 1.0)
    shift = register(terrain, road, places)
    height, slope, _ = plane(terrain.across(road, places, INNER, shift))
    demand("places without a height", np.isnan(height).sum(), 0, 0, 0)

    light = Ground(fetch("TQ56se-intensity.zip"), start)
    cuts, widths = measure_widths(light, road, places, shift)
    demand("share of the lap with an edge on both sides", np.isfinite(widths).all(0).mean(), 0.8, 1)
    print(f"  no edge on the left at {np.isnan(widths[0]).mean():.0%}, on the right at {np.isnan(widths[1]).mean():.0%} of the lap")
    measured, listed = np.nanmedian(widths, 1), np.median(reference[:, [3, 2]], 0)
    print(f"  left and right: median {measured.round(2)} m measured, {listed.round(2)} m in the reference")
    demand("median width against the reference, m", np.nanmedian(widths.sum(0)) - np.median(reference[:, 2] + reference[:, 3]), -1, 1)
    stop_if_failed()

    gravel = find_gravel(light, road, bends, shift, cuts, widths)

    kept = np.abs(height - median_filter(height, 11, mode="wrap")) < 0.3
    for power in range(30, -10, -1):
        z, matrix = control_points(road, places[kept], height[kept], 2.0**power)
        rough = np.sqrt(((matrix @ z - height[kept]) ** 2).mean())
        if rough < 0.05:
            break
    print(f"  heights: stiffness 2^{power}, {(~kept).sum()} of {len(kept)} left out, {rough * 100:.1f} cm beside the spline on average")
    bank = control_points(road, places[kept], np.arctan(slope[kept]), 2.0**power)[0]
    halves = []
    for side in widths:
        found = np.isfinite(side)
        filled = np.interp(cuts, cuts[found], side[found], period=length)
        smooth = np.convolve(np.r_[filled[-3:], filled, filled[:3]], np.full(7, 1 / 7), "valid")
        halves.append(control_points(road, cuts, smooth, 1e-3)[0])

    whole = blend(np.arange(KNOTS * FINE) / FINE, spline, -1)
    z -= whole[0] @ z
    line, tilt = whole @ z, np.degrees(whole @ bank)
    gradient = np.diff(line, append=line[0]) / (road[2] / FINE)
    # The way out of Paddock Hill Bend. 12 % had been expected; the survey itself falls by 17 % over 20 m, on seven parallel lines.
    demand("steepest descent", gradient.min(), -0.18, 0, 3)
    demand("steepest climb", gradient.max(), 0, 0.12, 3)
    demand("height range, m", np.ptp(line), 32, 42)
    for name, (begin, end, _) in zip(NAMES, bends):
        inside = slice(int(begin / road[2] * FINE), int(end / road[2] * FINE))
        apex = inside.start + np.abs((LINEAR @ road[3:])[inside]).argmax()
        print(f"       {name}: tightest at {apex * road[2] / FINE:.0f} m, banking {tilt[apex]:+.1f} degrees, height {line[apex]:+.1f} m")
    stop_if_failed()
    write(road, [z, bank, *halves], bends, gravel)
    print(f"written: {TABLE.relative_to(ROOT)}")


main()
