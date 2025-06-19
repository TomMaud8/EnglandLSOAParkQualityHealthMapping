# Main OSM park and feature extraction pipeline
# Kept very similar to original with some smaller adjustment to make it work for England counties rather than global cities
import argparse
import os
import geopandas as gpd
import osmium
import requests
import subprocess
from clint.textui import progress

from osmium_extractor.county import County
from osmium_extractor.couchdb import CouchDBUtil
from osmium_extractor.osmium_handlers import CollectorHandler

wkbfab = osmium.geom.WKBFactory()

# CLI argument parsing
# County rather than city and no OSM id because files being passed are already county-specific
# At the moment included rate-limiting for faster processing
parser = argparse.ArgumentParser()
parser.add_argument('--couchdb')
parser.add_argument('--county')
parser.add_argument('--lat', required=False, default=0, type=float)
parser.add_argument('--lon', required=False, default=0, type=float)
parser.add_argument('--radius', required=False, default=0, type=float)
parser.add_argument('--limit', required=False, default=10, type=int)

args = parser.parse_args()
print(args)

# Input conversion
county_key = args.county.lower().replace(" ", "-")
# Create the appropriate county couchdb if it already doesn't exist
print(requests.put(f'{args.couchdb}/osm_tags_cache_osmium_{county_key}'))

# Getting the county OSM file
# If not already saved then download it from Geofabrik
if not os.path.isfile(f"osmium_extractor/counties_osm/{county_key}.osm.pbf"):
    print(f"Downloading OSM region file for {args.county}")
    r = requests.get(f"https://download.geofabrik.de/europe/united-kingdom/england/{county_key}-latest.osm.pbf", stream=True)
    path = f"osmium_extractor/counties_osm/{county_key}.osm.pbf"
    with open(path, 'wb') as f:
        total_length = int(r.headers.get('content-length', 0))
        for chunk in progress.bar(r.iter_content(chunk_size=1024), expected_size=(total_length / 1024) + 1):
            if chunk:
                f.write(chunk)
                f.flush()

# Create a county object
# County object loads the boundary geometry, gets lat/lon (or computes centroid), and stores radius
COUNTY = County(args.county, f"osmium_extractor/counties_osm/{county_key}.osm.pbf", args.lat, args.lon, args.radius)
PBF_REGION = f"osmium_extractor/counties_osm/{county_key}"
couchdb_util = CouchDBUtil(args.couchdb, COUNTY.name)

# Run the osmium export to convert the .osm.pbf files to GeoJSON files
# Using the predetermined export configuration
subprocess.run([
    "osmium", "export", f"{PBF_REGION}.osm.pbf",
    "-o", f"{PBF_REGION}.geojson",
    "--geometry-types=polygon",
    "--overwrite",
    "-c", "osmium_extractor/export-config.json"
], check=True)

if not os.path.exists(f"{PBF_REGION}.geojson"):
    raise FileNotFoundError(f"Expected GeoJSON file not found: {PBF_REGION}.geojson")

# Park extraction
shapes_file = gpd.read_file(f"{PBF_REGION}.geojson")
# Using the get_parks function from the county class
# Filter out unnamed parks
parks = list(filter(lambda p: p.name, COUNTY.get_parks()))[:args.limit]

# Processing loop for each park
for i, park in enumerate(parks, 1):
    try:
        # Extract park geometry by it's OSM ID
        shape_of_park = park.compute_shape_osmium(shapes_file, write=True)
    except Exception as e:
        print(f"{park.osm_id}: {e}\n")
        continue

    print(f"{i} :: Processing {park.name}")
    boundary = f"osmium_extractor/parks_geojson/{park.osm_id}.geojson"
    output_file_name = f"osmium_extractor/parks_geojson/{park.osm_id}_elements.pbf"

    # Create new .pbf file that only contains the park boundaries
    try:
        subprocess.run([
            "osmium", "extract", "-p", boundary,
            "--output", output_file_name,
            "--overwrite", f"{PBF_REGION}.osm.pbf",
            "--strategy=smart"
        ], check=True)
    except subprocess.CalledProcessError as e:
        print(f"Extract failed for {park.name} ({park.osm_id})")
        continue

    if not os.path.exists(output_file_name):
        print(f"Output missing for {park.name} ({park.osm_id})")
        continue

    # Find all the elements inside the parks using the Collectorhandler helper class
    collection_handler = CollectorHandler(gpd.GeoDataFrame(shape_of_park))
    collection_handler.apply_file(output_file_name, locations=True, idx='flex_mem')
    # Filter out the actual park itself from the list of spaces
    park_elements = collection_handler.elements
    park_spaces = list(filter(lambda a: a[0] != park.osm_id, collection_handler.spaces))

    # Save park nodes and spaces in CouchDB
    for node in filter(lambda p: len(p[1]), park_elements):
        couchdb_util.save_node(node)
    for space in park_spaces:
        couchdb_util.save_area(space)

    if len(park_spaces) + len(park_elements):
        area_of_park = shape_of_park.to_crs({'proj': "cea"}).area / 10000
        couchdb_util.save_park({
            'tags': park.tags,
            '_id': str(park.osm_id),
            'type': 'park',
            'area': float(area_of_park.iloc[0]),
            'elements': list(set([str(n[0]) for n in park_elements])),
            # Store the area as string exactly like the original:
            'children': list(set([(str(n[0]), str(n[2])) for n in park_spaces]))
    })

print(f"Saved {len(parks)} parks to the couchDB.")
