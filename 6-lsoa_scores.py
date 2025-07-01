import geopandas as gpd
import pandas as pd
import argparse
import os

def load_data(city):
    lsoa_path = f"osmium_extractor/lsoas_geojson/{city}_lsoas_with_prescriptions.geojson"
    zones_path = f"./results/zones/influence_zones_{city}.geojson"
    activity_scores_path = f"./results/scores/parks/activities/park_scores_{city}.csv"
    health_scores_path = f"./results/scores/parks/health/park_scores_{city}.csv"

    lsoa_gdf = gpd.read_file(lsoa_path).to_crs("EPSG:3857")
    zones_gdf = gpd.read_file(zones_path).to_crs("EPSG:3857")
    activity_df = pd.read_csv(activity_scores_path)
    health_df = pd.read_csv(health_scores_path)

    # Normalize health_df column names
    health_df.columns = [col.lower() if col.lower() in ['anxiety', 'asthma', 'depression', 'diabetes', 'hypertension', 'osm_id', 'name'] else col for col in health_df.columns]

    return lsoa_gdf, zones_gdf, activity_df, health_df

def compute_weighted_scores(lsoa_gdf, zones_gdf, scores_df, score_type):
    score_columns = [col for col in scores_df.columns if col not in ['osm_id', 'name']]

    # Ensure consistent osm_id types
    zones_gdf['osm_id'] = zones_gdf['osm_id'].astype(str)
    scores_df['osm_id'] = scores_df['osm_id'].astype(str)

    merged_gdf = zones_gdf.merge(scores_df, on="osm_id")

    results = []

    for _, lsoa in lsoa_gdf.iterrows():
        lsoa_code = str(lsoa.get("geography code", "unknown"))
        lsoa_name = lsoa.get("lsoa_name", None) or lsoa.get("LSOA21NM", "")  # Try fallback names
        lsoa_geom = lsoa.geometry
        lsoa_area = lsoa_geom.area

        scores_accum = {col: 0.0 for col in score_columns}

        for _, park in merged_gdf.iterrows():
            intersection = lsoa_geom.intersection(park.geometry)
            if not intersection.is_empty and intersection.area > 0:
                intersect_area = intersection.area
                weight = intersect_area / lsoa_area
                for col in score_columns:
                    scores_accum[col] += park[col] * weight

        if any(value != 0.0 for value in scores_accum.values()):
            scores_accum = {
                "lsoa_code": lsoa_code,
                "lsoa_name": lsoa_name,
                **scores_accum
            }
            results.append(scores_accum)

    df = pd.DataFrame(results)
    if not df.empty:
        cols = ["lsoa_code", "lsoa_name"] + [col for col in df.columns if col not in ["lsoa_code", "lsoa_name"]]
        df = df[cols]

    return df

def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--city", required=True, help="City name, e.g., london")
    args = parser.parse_args()
    city = args.city.lower()

    lsoa_gdf, zones_gdf, activity_df, health_df = load_data(city)

    # Filter LSOAs with non-zero prescription data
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

    lsoa_gdf["prescription_sum"] = lsoa_gdf[prescription_cols].sum(axis=1)
    lsoa_gdf = lsoa_gdf[lsoa_gdf["prescription_sum"] > 0].drop(columns="prescription_sum")

    print(f"Filtered to {len(lsoa_gdf)} LSOA regions with non-zero prescription data.")

    print("Computing activity category scores...")
    activity_scores = compute_weighted_scores(lsoa_gdf, zones_gdf, activity_df, "activity")
    os.makedirs(f"./results/scores/lsoas/activities", exist_ok=True)
    activity_scores.to_csv(f"./results/scores/lsoas/activities/lsoa_scores_{city}.csv", index=False)

    print("Computing health scores...")
    health_scores = compute_weighted_scores(lsoa_gdf, zones_gdf, health_df, "health")
    os.makedirs(f"./results/scores/lsoas/health", exist_ok=True)
    health_scores.to_csv(f"./results/scores/lsoas/health/lsoa_scores_{city}.csv", index=False)

    print("Done.")

if __name__ == "__main__":
    main()
