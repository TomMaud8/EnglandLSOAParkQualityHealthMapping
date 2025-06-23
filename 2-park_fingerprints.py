# Park fingerprint collection
# Adapted from the original version
# Same functionality but also creates a separate fingerprints for the health aspects
import argparse
from collections import Counter, defaultdict
import pandas as pd
from tqdm import tqdm
from osmium_extractor.couchdb import CouchDBUtil

# Argument parsing
parser = argparse.ArgumentParser()
parser.add_argument('--couchdb')
parser.add_argument('--county')
args = parser.parse_args()
print(args)

# Database connection
couchdb_util = CouchDBUtil(args.couchdb, args.county)

# Load lexicon and health weights
activity_map = pd.read_csv('data/lexicon.csv')
weight_table = pd.read_csv('health_aspect_weights/activity_health_weights.csv')
activity_health_weighted = defaultdict(dict)
for _, row in weight_table.iterrows():
    activity_health_weighted[row['activity_category']][row['health_aspect']] = row['weight']
# Get list of all unique health aspects and activity categories
health_aspects = sorted(weight_table['health_aspect'].unique())
activity_categories = sorted(activity_map['activity_category'].unique())

# Normalize counter function to make sure tag weightings are fair and sum to 1
# Reusable function to be used for elements and spaces
def normalize_counter(counter):
    total = sum(counter.values())
    if total == 0:
        return counter
    return Counter({k: v / total for k, v in counter.items()})

# Helper function to convert activity scores to health aspect scores using the established weights
def map_health_aspects(activity_counter):
    health_counter = Counter()
    for activity, value in activity_counter.items():
        if activity not in activity_health_weighted:
            continue
        # Multiply the activity category values by the weight of the health aspect in that category
        # Sum the values up to get the health aspect results
        for aspect, weight in activity_health_weighted[activity].items():
            health_counter[aspect] += value * weight
    return health_counter

# Element count extraction
# Handle missing tags more safely than the original
def extract_elements(park):
    collected = Counter()
    for node in park['elements']:
        tags = couchdb_util.db[node]['tags']
        matched = Counter()
        for k, v in tags.items():
            rows = activity_map[(activity_map['key'] == k) & (activity_map['value'] == v)]
            for _, row in rows.iterrows():
                matched[row['activity_category']] += 1
        matched.pop('none', None)
        norm = normalize_counter(matched)
        collected.update(norm)
    return collected

# Space count extraction
# Same logic as original but written slightly differently for more robustness
def extract_spaces(park):
    collected = Counter()
    for way, way_area in park.get('children', []):
        entry = couchdb_util.db.get(way)
        if not entry or entry.get('type') != 'area':
            continue
        tags = entry['tags']
        matched = Counter()
        for k, v in tags.items():
            rows = activity_map[(activity_map['key'] == k) & (activity_map['value'] == v)]
            for _, row in rows.iterrows():
                matched[row['activity_category']] += 1
        matched.pop('none', None)
        total = sum(matched.values())
        if total == 0:
            continue
        try:
            area_val = float(way_area)
        except:
            area_val = 0.0
        for act, c in matched.items():
            collected[act] += (c / total) * area_val
    return collected

# Extract elements for health aspect counts
def extract_elements_health(park):
    return map_health_aspects(extract_elements(park))

# Extract spaces for health aspect counts
def extract_spaces_health(park):
    return map_health_aspects(extract_spaces(park))

# Adjust Overlaps
# Handle cases where total tag spaces exceed the park's area
# Scale down the value proportionally
def adjust_overlaps(df, kind_list, prefix=""):
    df = df.fillna(0)
    rs = df[~df['name'].isna()].copy()
    space_cols = [f"{prefix}{cat}_spaces" for cat in kind_list]
    rs['percent_matched'] = rs[space_cols].sum(axis=1) / rs['area']
    overlaps = rs[rs['percent_matched'] > 1]
    for col in space_cols:
        overlaps[col] = overlaps[col] / overlaps['percent_matched']
    return pd.concat([rs[rs['percent_matched'] <= 1], overlaps])

# Main processing loop to create park fingerprints
# Slightly changed from the original for better edge case handling and robustness
characterizations_activity = []
characterizations_health = []
parks = list(couchdb_util.db.find({'selector': {'type': 'park'}, 'limit': 10**7}))
for park in tqdm(parks, desc=args.county):
    if not park['tags'].get('name'):
        continue

    # Element and space extraction for both activity categories and health aspects
    activity_elements = extract_elements(park)
    activity_spaces = extract_spaces(park)
    health_elements = extract_elements_health(park)
    health_spaces = extract_spaces_health(park)

    # Shared fingerprint metadata
    base = {
        'osm_id': park.id,
        'name': park['tags'].get('name', ''),
        'area': park['area'],
        'total_elements': len(park['elements']),
        'total_spaces': len(park.get('children', []))
    }

    # Activity category fingerprint
    act_record = base.copy()
    for cat in activity_elements:
        act_record[f"{cat}_elements"] = activity_elements[cat]
    for cat in activity_spaces:
        act_record[f"{cat}_spaces"] = activity_spaces[cat]
    characterizations_activity.append(act_record)

    # Health aspect fingerprint
    health_record = base.copy()
    for h in health_elements:
        health_record[f"{h}_elements"] = health_elements[h]
    for h in health_spaces:
        health_record[f"{h}_spaces"] = health_spaces[h]
    characterizations_health.append(health_record)

# Create and save DataFrames
df_activity = pd.DataFrame(characterizations_activity)
df_health = pd.DataFrame(characterizations_health)

# Making sure that all columns exist
# Filling in missing columns for consistency
for col in [f"{cat}_{kind}" for cat in activity_categories for kind in ['elements', 'spaces']]:
    if col not in df_activity.columns:
        df_activity[col] = 0

for col in [f"{h}_{kind}" for h in health_aspects for kind in ['elements', 'spaces']]:
    if col not in df_health.columns:
        df_health[col] = 0

# Adjust overlaps
df_activity = adjust_overlaps(df_activity, activity_categories)
df_health = adjust_overlaps(df_health, health_aspects)

# Save files
fingerprint_activity_out = f"results/fingerprints/activities/park_fingerprints_{args.county}.csv"
fingerprint_health_out = f"results/fingerprints/health/park_fingerprints_health_{args.county}.csv"
df_activity.to_csv(fingerprint_activity_out, index=False)
df_health.to_csv(fingerprint_health_out, index=False)

print(f"Activity category fingerprints saved to {fingerprint_activity_out}")
print(f"Health aspect fingerprints saved to {fingerprint_health_out}")
