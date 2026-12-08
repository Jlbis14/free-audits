# Scoring

Each result earns points by status: pass 1, warn 0.5, fail 0. Results marked not applicable are ignored.

A result counts in proportion to its severity. The weights are set in `config/scoring.json`: critical 5, high 3, medium 2, low 1.

A category score is the weighted share of points earned, shown from 0 to 100. The overall score is the weighted average of the category scores, using the category weights in the same file. Bands: 80 and above is good, 60 to 79 is fair and below 60 is poor.
