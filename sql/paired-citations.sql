WITH matched AS (
  SELECT earlier.model, earlier.market, earlier.prompt, earlier.replicate
  FROM observation earlier
  JOIN observation later
    ON later.brand = earlier.brand
    AND later.model = earlier.model
    AND later.market = earlier.market
    AND later.prompt = earlier.prompt
    AND later.replicate = earlier.replicate
  WHERE earlier.brand = :brand
    AND earlier.snapshot = :baseline AND earlier.status = 'success'
    AND later.snapshot = :candidate AND later.status = 'success'
),
counts AS (
  SELECT citation.domain,
    SUM(citation.snapshot = :baseline) AS baseline_citations,
    SUM(citation.snapshot = :candidate) AS candidate_citations
  FROM citation
  JOIN matched USING (model, market, prompt, replicate)
  WHERE citation.brand = :brand AND citation.snapshot IN (:baseline, :candidate)
  GROUP BY citation.domain
)
SELECT domain, baseline_citations, candidate_citations,
  candidate_citations - baseline_citations AS delta
FROM counts
ORDER BY ABS(candidate_citations - baseline_citations) DESC, domain;
