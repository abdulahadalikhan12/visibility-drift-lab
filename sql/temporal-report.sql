WITH filtered AS (
  SELECT *
  FROM observation
  WHERE brand = :brand AND snapshot IN (:baseline, :candidate)
),
baseline AS (
  SELECT * FROM filtered WHERE snapshot = :baseline
),
candidate AS (
  SELECT * FROM filtered WHERE snapshot = :candidate
),
keys AS (
  SELECT model, market, prompt, replicate FROM baseline
  UNION
  SELECT model, market, prompt, replicate FROM candidate
),
aligned AS (
  SELECT
    keys.*,
    baseline.status AS baseline_status,
    baseline.present AS baseline_present,
    candidate.status AS candidate_status,
    candidate.present AS candidate_present,
    CASE WHEN baseline.status = 'success' AND candidate.status = 'success'
      THEN 1 ELSE 0 END AS matched
  FROM keys
  LEFT JOIN baseline USING (model, market, prompt, replicate)
  LEFT JOIN candidate USING (model, market, prompt, replicate)
),
segments AS (
  SELECT 'overall' AS scope, NULL AS model, NULL AS market,
    baseline_status, baseline_present, candidate_status, candidate_present, matched
  FROM aligned
  UNION ALL
  SELECT 'segment' AS scope, model, market,
    baseline_status, baseline_present, candidate_status, candidate_present, matched
  FROM aligned
),
counts AS (
  SELECT scope, model, market,
    COUNT(*) AS observed_keys,
    COALESCE(SUM(baseline_status = 'success'), 0) AS baseline_success,
    COALESCE(SUM(candidate_status = 'success'), 0) AS candidate_success,
    COALESCE(SUM(baseline_status = 'failed'), 0) AS baseline_failed,
    COALESCE(SUM(candidate_status = 'failed'), 0) AS candidate_failed,
    COALESCE(SUM(baseline_status IS NULL), 0) AS baseline_missing,
    COALESCE(SUM(candidate_status IS NULL), 0) AS candidate_missing,
    COALESCE(SUM(baseline_present), 0) AS baseline_visible,
    COALESCE(SUM(candidate_present), 0) AS candidate_visible,
    COALESCE(SUM(matched), 0) AS matched_success,
    COALESCE(SUM(CASE WHEN matched THEN baseline_present END), 0) AS matched_baseline_visible,
    COALESCE(SUM(CASE WHEN matched THEN candidate_present END), 0) AS matched_candidate_visible
  FROM segments
  GROUP BY scope, model, market
)
SELECT *,
  1.0 * baseline_visible / NULLIF(baseline_success, 0) AS pooled_baseline_rate,
  1.0 * candidate_visible / NULLIF(candidate_success, 0) AS pooled_candidate_rate,
  1.0 * candidate_visible / NULLIF(candidate_success, 0)
    - 1.0 * baseline_visible / NULLIF(baseline_success, 0) AS pooled_delta,
  1.0 * matched_success / NULLIF(observed_keys, 0) AS pair_coverage,
  1.0 * (matched_candidate_visible - matched_baseline_visible) / NULLIF(matched_success, 0) AS paired_delta
FROM counts
ORDER BY scope, model, market;
