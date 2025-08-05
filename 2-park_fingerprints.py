# Park fingerprint extraction
# Original code is from project by Dietz et al.

import argparse
from collections import Counter
import pandas as pd
from tqdm import tqdm
from osmium_extractor.couchdb import CouchDBUtil

parser = argparse.ArgumentParser()
parser.add_argument('--couchdb')
parser.add_argument('--city')
args = parser.parse_args()
print(args)

couchdb_util = CouchDBUtil(args.couchdb, args.city)

activity_map = pd.read_csv('data/lexicon.csv')

# Instead of hardcoding the categories I define a list and then get the column names dynamically
# Expected activity categories
activity_categories = ["social", "physical", "cultural", "nature", "environmental"]
element_columns = [f"{cat}_elements" for cat in activity_categories]
space_columns = [f"{cat}_spaces" for cat in activity_categories]

# Element extraction
def extract_elements(park):
    collected_elements = Counter()
    for node in park['elements']:
        node_tag_matched = Counter()
        for key, value in couchdb_util.db[node]['tags'].items():
            matched_activity = activity_map[(activity_map['key'] == key) & (activity_map['value'] == value)]
            if len(matched_activity.index):
                for index, row in matched_activity.iterrows():
                    node_tag_matched[matched_activity.loc[index, 'activity_category']] += 1
        # Use pop instead of del to remove any 'none' values
        node_tag_matched.pop('none', None)
        for act, c in node_tag_matched.items():
            collected_elements[act] += c / sum(node_tag_matched.values())
    return collected_elements

# Space extraction
def extract_spaces(park):
    collected_space = Counter()
    if 'children' not in park:
        return collected_space
    for way, way_area in park['children']:
        way_tag_matched = Counter()
        way_entry = couchdb_util.db[way]
        if way_entry['type'] == 'area':
            for key, value in way_entry['tags'].items():
                matched_activity = activity_map[(activity_map['key'] == key) & (activity_map['value'] == value)]
                if len(matched_activity.index):
                    for index, row in matched_activity.iterrows():
                        way_tag_matched[matched_activity.loc[index, 'activity_category']] += 1
            # Use pop instead of del to remove any 'none' values
            way_tag_matched.pop('none', None)
            for act, c in way_tag_matched.items():
                collected_space[act] += (c / sum(way_tag_matched.values())) * float(way_area)
    return collected_space

# Changed to be more generalised and loop over the dynamic columns
def adjust_overlaps(park_fingerprints):
    park_fingerprints = park_fingerprints.fillna(0)
    rs = park_fingerprints[~park_fingerprints['name'].isna()]
    rs = rs.assign(percent_matched=rs[space_columns].sum(axis=1, skipna=True) / rs['area'])
    parks_overlaps = rs[rs['percent_matched'] > 1].copy()
    for col in space_columns:
        parks_overlaps[col] = parks_overlaps[col] / parks_overlaps['percent_matched']
    return pd.concat([rs[rs['percent_matched'] <= 1], parks_overlaps])

characterizations = []
parks_of_city = list(couchdb_util.db.find({'selector': {'type': 'park'}, 'limit': 10 ** 7}))
for i, park in tqdm(enumerate(parks_of_city, 1), desc=args.city, total=len(parks_of_city)):
    if not park['tags'].get('name', ''):
        continue
    activities_elements = extract_elements(park)
    activities_spaces = extract_spaces(park)
    # Use `|` for dictionary unpacking and do not use .most_common()
    characterizations.append(
        {'osm_id': park.id, 'name': park['tags'].get('name', ''), 'area': park['area'],
         'total_elements': len(park['elements']), 'total_spaces': len(park['children'])} |
        {f"{category}_elements": count for category, count in activities_elements.items()} |
        {f"{category}_spaces": space for category, space in activities_spaces.items()}
    )

fingerprints = pd.DataFrame(characterizations)

# Make sure that all expected element and space columns exist, even if they are empty
for col in element_columns + space_columns:
    if col not in fingerprints.columns:
        fingerprints[col] = 0.0

fingerprints = adjust_overlaps(fingerprints)

# Save the selected columns to CSV using the defined variables rather than hardcoding
output_columns = ["osm_id", "name", "area", "total_elements", "total_spaces"] + element_columns + space_columns
fingerprints[output_columns].to_csv(f"results/fingerprints/park_fingerprints_{args.city}.csv", index=False)
