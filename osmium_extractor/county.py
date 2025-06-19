# County extraction/processing class

import os
import geopandas as gpd
import osmium
from haversine import Unit, haversine
from shapely import Point
from osmium_extractor.osmium_handlers import ParkCollector

# Helper object to convert OSM geometries to WKB format
wkbfab = osmium.geom.WKBFactory()

# County class
class County:
    # Get county details
    def __init__(self, name, file, lat=0, lon=0, radius=0):
        # Set attributes and compute county geometry using the _get_geo() function
        print(f"County: {name}.")
        self.name = name
        self.osm_file = file
        self.geo = self._get_geo()
        # Get latitude and longitude or set them through centroid
        if lat and lon:
            self.lat = lat
            self.lon = lon
        else:
            centroid = self.geo.centroid
            self.lon = centroid.x
            self.lat = centroid.y
        self.radius = radius

    # Determine if specific coordinates are inside the county boundary
    def contains_point(self, lat, lon):
        dist = -1
        if self.radius:
            dist = haversine((self.lat, self.lon), (lat, lon), unit=Unit.KILOMETERS)
        return dist < self.radius and any(self.geo.contains(Point(lon, lat)))

    # Extract all parks within the county boundary from the OSM file
    def get_parks(self):
        print("Collecting parks...")
        # Using the ParkCollector class from osmium_handlers.py
        return ParkCollector(self.osm_file).collect_parks(self.geo, self.lat, self.lon, self.radius)

    def __repr__(self):
        return f"{self.name}"

    def __str__(self):
        return f"{self.name}"

    # Get county geometry
    # This does not get the osm id for filtering because now the specific county files are being passed instead of a larger region
    # Because of this there is also no need for an additional handler function and filtering
    def _get_geo(self):
        # Set output path
        os.makedirs("osmium_extractor/counties_geojson", exist_ok=True)
        geojson_path = f"osmium_extractor/counties_geojson/{self.name}.geojson"
        # Use osmium command line tool to export all polygons from the county .osm.pbf file into a GeoJSON file
        print("Getting polygons from .osm.pbf file...")
        os.system(f"osmium export {self.osm_file} -o {geojson_path} --geometry-types=polygon --overwrite -c osmium_extractor/export-config.json")
        # Load GeoJSON using geopandas
        county = gpd.read_file(geojson_path)
        # Merge into one geometry
        return county.dissolve()

    # Enable point in county syntax to efficiently get points
    def __contains__(self, point):
        if self.radius:
            return haversine((self.lat, self.lon), (point.y, point.x), unit=Unit.KILOMETERS) < self.radius
        return any(self.geo.contains(point))
