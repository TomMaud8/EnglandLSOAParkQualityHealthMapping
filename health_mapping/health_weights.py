import pandas as pd

# Load the CSV file (make sure the filename is correct)
file_path = "health_mapping.csv"  # change this to the correct path if needed
df = pd.read_csv(file_path)

# Fill down missing values in 'Activity Category'
df['Activity Category'] = df['Activity Category'].fillna(method='ffill')

# Group by Activity Category and Health Burden Improvement to count occurrences
burden_counts = df.groupby(['Activity Category', 'Health Burden Improvement']).size().unstack(fill_value=0)

# Normalize the counts row-wise (per activity category)
burden_normalized = burden_counts.div(burden_counts.sum(axis=1), axis=0)

# Save the normalized data to CSV
output_csv_path = "health_weights.csv"
burden_normalized.to_csv(output_csv_path)

print(f"Health burden data saved to: {output_csv_path}")
