# Get prescription data in the area of the park influence zones
import os
import geopandas as gpd
import pandas as pd
import argparse

# Main function
def extract_prescriptions(county_name):
    raw_data_dir = "./data/medsat"
    zones_dir = "./results/zones"
    output_dir = "./results/prescriptions"
    os.makedirs(output_dir, exist_ok=True)

    # Get park influence zones
    zone_path = os.path.join(zones_dir, f"influence_zones_{county_name}.geojson")
    if not os.path.exists(zone_path):
        print(f"No influence zone file found for {county_name} at {zone_path}")
        return
    zones_gdf = gpd.read_file(zone_path).to_crs(epsg=27700)

    # Variable used to store the GeoDataFrames of all the matching prescription points for each park
    results_by_park = []

    # Process each year provided by MedSat
    for year in ['2019', '2020']:
        master_file = f"{year}_spatial_raw_master.geojson"
        master_path = os.path.join(raw_data_dir, master_file)

        if not os.path.exists(master_path):
            print(f"Medsat file not found: {master_path}")
            continue

        print(f"Processing {master_file}...")

        # Get prescription points
        points_gdf = gpd.read_file(master_path).to_crs(zones_gdf.crs)

        # Iterate over park influence zones
        for idx, zone in zones_gdf.iterrows():
            park_osm_id = zone['osm_id']
            zone_geom = zone['geometry']

            # Filter prescription points that are contained in the influence zone and skip if empty
            prescriptions_within = points_gdf[points_gdf.within(zone_geom)].copy()
            if prescriptions_within.empty:
                continue

            prescriptions_within['osm_id'] = park_osm_id
            prescriptions_within['year'] = year

            # Select relevant columns from the raw files:
            # - osm_id and year for context
            # - columns starting with 'o_' (which are the outcome metrics)
            # - geometry to retain spatial information of the health outcome points
            cols_to_keep = ['osm_id', 'year'] + [col for col in prescriptions_within.columns if col.startswith('o_')] + ['geometry']
            prescriptions_within = prescriptions_within[cols_to_keep]

            # Store to concatenate later
            results_by_park.append(prescriptions_within)

    # Combine and save results
    if results_by_park:
        full_output = pd.concat(results_by_park, ignore_index=True)

        # Output file path
        output_path = os.path.join(output_dir, f"prescriptions_{county_name}.geojson")

        # Save combined results as GeoJSON
        full_output.to_file(output_path, driver='GeoJSON')
        print(f"Saved prescription points to {output_path}")
    else:
        print("No matching prescription points found")

if __name__ == "__main__":
    parser = argparse.ArgumentParser(description="Extract prescription points within park influence zones.")
    parser.add_argument("--county", required=True, type=str, help="County name")
    args = parser.parse_args()
    extract_prescriptions(args.county)
