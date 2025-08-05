# City and park extraction
# Original code is from project by Dietz et al.

import argparse
import os
import subprocess
import random
import geopandas as gpd
import osmium
import requests
from clint.textui import progress
from osmium_extractor.city import City
from osmium_extractor.couchdb import CouchDBUtil
from osmium_extractor.osmium_handlers import CollectorHandler

wkbfab = osmium.geom.WKBFactory()

parser = argparse.ArgumentParser()
parser.add_argument('--couchdb')
parser.add_argument('--city')
parser.add_argument('--osm_id')
parser.add_argument('--region')
parser.add_argument('--lat', required=False, default=0, type=float)
parser.add_argument('--lon', required=False, default=0, type=float)
parser.add_argument('--radius', required=False, default=0, type=float)
# Added an optional limit feature for testing smaller sample sizes
parser.add_argument('--limit', required=False, type=int, help='Get random sample of n parks')

args = parser.parse_args()
print(args)

# Functionality kept the same but pathing organization changed slightly
region_key = args.region.replace("/", "-")
city_dir = f"osmium_extractor/parks_geojson/{args.city}"
os.makedirs(city_dir, exist_ok=True)

print(requests.put(f'{args.couchdb}/osm_tags_cache_osmium_{args.city}'))
if not os.path.isfile(f"osmium_extractor/regions_geojson/{region_key}.osm.pbf"):
    print(f"Downloading OSM region file for {args.city}")
    r = requests.get(f"https://download.geofabrik.de/{args.region}-latest.osm.pbf", stream=True)
    path = f"osmium_extractor/regions_geojson/{region_key}.osm.pbf"
    with open(path, 'wb') as f:
        total_length = int(r.headers.get('content-length'))
        for chunk in progress.bar(r.iter_content(chunk_size=1024), expected_size=(total_length / 1024) + 1):
            if chunk:
                f.write(chunk)
                f.flush()

CITY = City(args.city, args.osm_id, f"osmium_extractor/regions_geojson/{region_key}.osm.pbf", args.lat, args.lon, args.radius)

PBF_REGION = f"osmium_extractor/regions_geojson/{region_key}"

couchdb_util = CouchDBUtil(args.couchdb, CITY.name)

# Replaced os.system with subprocess.run
try:
    subprocess.run([
        "osmium", "export", f"{PBF_REGION}.osm.pbf",
        "-o", f"{PBF_REGION}.geojson",
        "--geometry-types=polygon",
        "--overwrite",
        "-c", "osmium_extractor/export-config.json"
    ], check=True)
except subprocess.CalledProcessError as e:
    print(f"Osmium export failed: {e}")
    exit(1)

shapes_file = gpd.read_file(f"{PBF_REGION}.geojson")

# Limit feature functionality
# Used for testing purposes
# Get named parks
all_parks = list(filter(lambda p: p.name, CITY.get_parks()))
# If the limit parameter is specified then take a random sample of that many parks
if args.limit is not None and args.limit > 0:
    parks = random.sample(all_parks, min(args.limit, len(all_parks)))
else:
    parks = all_parks

for i, park in enumerate(parks, 1):
    boundary = f"{city_dir}/{park.osm_id}.geojson"
    try:
        shape_of_park = park.compute_shape_osmium(shapes_file, write=False)
        shape_of_park.to_file(boundary, driver="GeoJSON")
    except Exception as e:
        print(f"{park.osm_id}: {e}\n")
        continue
    print(f"{i} :: Processing {park.name}")
    output_file_name = f"{city_dir}/{park.osm_id}_elements.pbf"
    # Replaced os.system with subprocess.run
    try:
        subprocess.run([
            "osmium", "extract",
            "-p", boundary,
            "--output", output_file_name,
            "--overwrite", f"{PBF_REGION}.osm.pbf",
            "--strategy=smart"
        ], check=True)
    except subprocess.CalledProcessError as e:
        print(f"Osmium extract failed for park {park.name} ({park.osm_id}): {e}")
        continue

    collection_handler = CollectorHandler(gpd.GeoDataFrame(shape_of_park))
    collection_handler.apply_file(output_file_name, locations=True, idx='flex_mem')
    park_elements = collection_handler.elements
    park_spaces = list(filter(lambda a: a[0] != park.osm_id, collection_handler.spaces))

    for node in filter(lambda p: len(p[1]), park_elements):
        couchdb_util.save_node(node)
    for space in park_spaces:
        couchdb_util.save_area(space)

    if len(park_spaces) + len(park_elements):
        area_of_park = shape_of_park.to_crs({'proj': "cea"}).area / 10000
        couchdb_util.save_park({'tags': park.tags,
                                '_id': str(park.osm_id),
                                'type': 'park',
                                'area': float(area_of_park.iloc[0]),
                                'elements': list(set([str(n[0]) for n in park_elements])),
                                'children': list(set([(str(n[0]), str(n[2])) for n in park_spaces]))
                                })

print(f"Saved {len(parks)} parks to the couchDB.")