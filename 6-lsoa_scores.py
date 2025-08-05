# Script to calculate the city lsoa scores

import geopandas as gpd
import pandas as pd
import argparse
import os

# Load all required data to calculate the lsoa scores
def load_data(city):
    # LSOA polygons with prescription data
    lsoa_path = f"osmium_extractor/lsoas_geojson/{city}_lsoas_with_prescriptions.geojson"
    # Park influence zones
    zones_path = f"./results/zones/influence_zones_{city}.geojson"
    # Park activity scores
    activity_scores_path = f"./results/scores/parks/activities/park_scores_{city}.csv"
    # Park health scores
    health_scores_path = f"./results/scores/parks/health/park_scores_{city}.csv"

    lsoa_gdf = gpd.read_file(lsoa_path).to_crs("EPSG:3857")
    zones_gdf = gpd.read_file(zones_path).to_crs("EPSG:3857")
    activity_df = pd.read_csv(activity_scores_path)
    health_df = pd.read_csv(health_scores_path)

    # Return data
    return lsoa_gdf, zones_gdf, activity_df, health_df

# Compute lsoa scores
def compute_lsoa_scores(lsoa_gdf, zones_gdf, scores_df):
    # Get all the scoring columns
    score_columns = [col for col in scores_df.columns if col not in ['osm_id', 'name']]

    # Ensure consistent osm_id types for both scoring data frames
    zones_gdf['osm_id'] = zones_gdf['osm_id'].astype(str)
    scores_df['osm_id'] = scores_df['osm_id'].astype(str)

    # Join park scores with the park zone geometries using osm_id
    merged_gdf = zones_gdf.merge(scores_df, on="osm_id")

    results = []

    # Loop over every lsoa polygon
    for _, lsoa in lsoa_gdf.iterrows():
        # Extract lsoa metadata
        lsoa_code = str(lsoa.get("geography code", "unknown"))
        lsoa_name = lsoa.get("lsoa_name", None) or lsoa.get("LSOA21NM", "")
        lsoa_geom = lsoa.geometry
        lsoa_area = lsoa_geom.area

        # Score accumulator
        scores_accum = {col: 0.0 for col in score_columns}

        # Scoring functionality
        # For each park
        for _, park in merged_gdf.iterrows():
            # Get intersecting park influence zone geometry if there is an intersection with the lsoa
            intersection = lsoa_geom.intersection(park.geometry)
            if not intersection.is_empty and intersection.area > 0:
                # Get the area of the intersection
                intersect_area = intersection.area
                # Divide the area of intersection by the total area of the lsoa to get the weight of the intersection
                weight = intersect_area / lsoa_area
                # Multiply each park's score by the weight and add it to the lsoa's cumulative score
                for col in score_columns:
                    scores_accum[col] += park[col] * weight

        # Store results if they are not 0
        if any(value != 0.0 for value in scores_accum.values()):
            scores_accum = {
                "lsoa_code": lsoa_code,
                "lsoa_name": lsoa_name,
                **scores_accum
            }
            results.append(scores_accum)

    # Return the data frame with the results
    df = pd.DataFrame(results)
    if not df.empty:
        cols = ["lsoa_code", "lsoa_name"] + [col for col in df.columns if col not in ["lsoa_code", "lsoa_name"]]
        df = df[cols]
    return df

# Main function
def main():
    # Get city argument
    parser = argparse.ArgumentParser()
    parser.add_argument("--city", required=True, help="City name, e.g., london")
    args = parser.parse_args()
    city = args.city.lower()

    lsoa_gdf, zones_gdf, activity_df, health_df = load_data(city)

    # Get prescription data
    prescription_cols = [
        'o_diabetes_quantity_per_capita',
        'o_hypertension_quantity_per_capita',
        'o_depression_quantity_per_capita',
        'o_anxiety_quantity_per_capita',
        'o_asthma_quantity_per_capita'
    ]
    prescription_cols = [col for col in prescription_cols if col in lsoa_gdf.columns]
    if not prescription_cols:
        print("No prescription columns found in LSOA GeoDataFrame. Exiting.")
        return

    # Filter out the lsoa's with zero total prescription counts
    lsoa_gdf["prescription_sum"] = lsoa_gdf[prescription_cols].sum(axis=1)
    lsoa_gdf = lsoa_gdf[lsoa_gdf["prescription_sum"] > 0].drop(columns="prescription_sum")
    print(f"Filtered {len(lsoa_gdf)} LSOA regions")

    # Compute activity category scores
    print("Computing activity category scores...")
    activity_scores = compute_lsoa_scores(lsoa_gdf, zones_gdf, activity_df)
    os.makedirs(f"./results/scores/lsoas/activities", exist_ok=True)
    activity_scores.to_csv(f"./results/scores/lsoas/activities/lsoa_scores_{city}.csv", index=False)

    # Compute health category scores
    print("Computing health scores...")
    health_scores = compute_lsoa_scores(lsoa_gdf, zones_gdf, health_df)
    os.makedirs(f"./results/scores/lsoas/health", exist_ok=True)
    health_scores.to_csv(f"./results/scores/lsoas/health/lsoa_scores_{city}.csv", index=False)

    print("Finished calculating scores.")

if __name__ == "__main__":
    main()
