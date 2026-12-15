import type { ParsedKeywordRow } from '@/lib/parsers/googleAdsCsv';

export interface KeywordAuditContext {
  accountName: string;
  monthlyBudget: number;
  targetCpa: number;
  targetRoas: number;
}

export interface KeywordAuditFinding {
  severity: 'critical' | 'warning' | 'opportunity';
  category: string;
  title: string;
  description: string;
  recommendedAction: string;
  entityName: string;
  estimatedMonthlyImpact: number;
  metricValue: number | null;
}

function isInactiveStatus(status: string): boolean {
  const s = status.toLowerCase();
  return s.includes('paused') || s.includes('removed');
}

function diagnoseWeakComponents(kw: ParsedKeywordRow): {
  labels: string[];
  fix: string;
} {
  const labels: string[] = [];
  const actions: string[] = [];

  if (kw.expCtr === 'Below average') {
    labels.push('Exp. CTR');
    actions.push('rewrite RSA headlines with tighter intent match and stronger offers/CTAs');
  }
  if (kw.adRelevance === 'Below average') {
    labels.push('Ad Relevance');
    actions.push('split into a tighter single-theme ad group and put the exact keyword in Headline 1');
  }
  if (kw.landingPageExp === 'Below average') {
    labels.push('Landing Page Exp.');
    actions.push('align H1/above-the-fold copy with the keyword and improve mobile load speed');
  }

  return {
    labels,
    fix:
      actions.length > 0
        ? `Fix root cause: ${actions.join('; ')}.`
        : 'Review ad group structure, search term alignment, and landing page message match.',
  };
}

export function auditKeywords(
  keywords: ParsedKeywordRow[],
  ctx: KeywordAuditContext
): KeywordAuditFinding[] {
  const findings: KeywordAuditFinding[] = [];
  if (keywords.length === 0) return findings;

  const activeKeywords = keywords.filter((k) => !isInactiveStatus(k.keywordStatus));
  const targetCpa = ctx.targetCpa > 0 ? ctx.targetCpa : 75;

  // 1. Account-wide Spend-Weighted Quality Score & #1 Bottleneck Diagnosis
  const scoredWithSpend = activeKeywords.filter(
    (k) => k.qualityScore !== null && k.cost > 0
  );
  const scoredSpend = scoredWithSpend.reduce((s, k) => s + k.cost, 0);

  if (scoredSpend >= 100) {
    const weightedQs =
      scoredWithSpend.reduce((s, k) => s + (k.qualityScore ?? 0) * k.cost, 0) /
      scoredSpend;

    const lpWeakSpend = scoredWithSpend
      .filter((k) => k.landingPageExp === 'Below average')
      .reduce((s, k) => s + k.cost, 0);
    const adRelWeakSpend = scoredWithSpend
      .filter((k) => k.adRelevance === 'Below average')
      .reduce((s, k) => s + k.cost, 0);
    const ctrWeakSpend = scoredWithSpend
      .filter((k) => k.expCtr === 'Below average')
      .reduce((s, k) => s + k.cost, 0);

    const lowQsSpend = scoredWithSpend
      .filter((k) => (k.qualityScore ?? 10) <= 4)
      .reduce((s, k) => s + k.cost, 0);

    const bottlenecks = [
      {
        name: 'Landing Page Experience',
        spend: lpWeakSpend,
        action:
          'Prioritize dedicated landing pages with matching H1s, faster mobile speed, and clearer conversion forms.',
      },
      {
        name: 'Ad Relevance',
        spend: adRelWeakSpend,
        action:
          'Split bloated ad groups into tighter keyword themes and mirror core keywords directly in RSA Headlines 1–2.',
      },
      {
        name: 'Expected CTR',
        spend: ctrWeakSpend,
        action:
          'Refresh RSA headlines with stronger differentiators, add callouts/sitelinks, and tighten loose Broad Match keywords.',
      },
    ].sort((a, b) => b.spend - a.spend);

    const topDriver = bottlenecks[0];

    if (weightedQs < 5.5 || lowQsSpend / scoredSpend >= 0.25) {
      findings.push({
        severity: weightedQs < 4.5 ? 'critical' : 'warning',
        category: 'quality_score',
        title: `Spend-Weighted Quality Score is ${weightedQs.toFixed(1)}/10 (${Math.round((lowQsSpend / scoredSpend) * 100)}% on QS ≤ 4)`,
        description: `$${lowQsSpend.toFixed(2)} of $${scoredSpend.toFixed(2)} scored spend is running on Quality Score 4 or lower, inflating CPCs and driving Search Lost IS (Rank). Top bottleneck: ${topDriver.name} ($${topDriver.spend.toFixed(2)} affected).`,
        recommendedAction: topDriver.action,
        entityName: ctx.accountName,
        estimatedMonthlyImpact: Number((lowQsSpend * 0.25).toFixed(2)),
        metricValue: Number(weightedQs.toFixed(2)),
      });
    }
  }

  // 2. Critical: High-Spend Low Quality Score Keywords (QS <= 4)
  const lowQsBleeders = activeKeywords
    .filter((k) => k.qualityScore !== null && k.qualityScore <= 4 && k.cost >= 50)
    .sort((a, b) => b.cost - a.cost)
    .slice(0, 8);

  for (const kw of lowQsBleeders) {
    const diag = diagnoseWeakComponents(kw);
    const weakText =
      diag.labels.length > 0 ? `Weak factors: ${diag.labels.join(', ')}.` : '';

    findings.push({
      severity: kw.cost >= targetCpa * 1.5 || kw.conversions === 0 ? 'critical' : 'warning',
      category: 'quality_score',
      title: `Low Quality Score (${kw.qualityScore}/10) on "${kw.keyword}"`,
      description: `"${kw.keyword}" [${kw.matchType}] in ${kw.campaignName}${kw.adGroupName ? ` → ${kw.adGroupName}` : ''} spent $${kw.cost.toFixed(2)} (${kw.clicks} clicks, ${kw.conversions} conv.) at QS ${kw.qualityScore}/10. ${weakText}`,
      recommendedAction:
        kw.conversions === 0
          ? `Pause "${kw.keyword}" or isolate it into a dedicated ad group. ${diag.fix}`
          : diag.fix,
      entityName: kw.keyword,
      estimatedMonthlyImpact: Number((kw.cost * 0.3).toFixed(2)),
      metricValue: kw.qualityScore,
    });
  }

  // 3. Critical: Bleeding Zero-Conversion Keywords (not already flagged as low QS)
  const flaggedSet = new Set(lowQsBleeders.map((k) => `${k.campaignName}|${k.keyword}`));
  const zeroConvThreshold = Math.max(targetCpa * 1.5, 100);

  const bleedingKeywords = activeKeywords
    .filter(
      (k) =>
        k.conversions === 0 &&
        k.cost >= zeroConvThreshold &&
        !flaggedSet.has(`${k.campaignName}|${k.keyword}`)
    )
    .sort((a, b) => b.cost - a.cost)
    .slice(0, 8);

  for (const kw of bleedingKeywords) {
    findings.push({
      severity: 'critical',
      category: 'keyword_waste',
      title: `Bleeding Keyword: "${kw.keyword}" spent $${kw.cost.toFixed(2)} with 0 conversions`,
      description: `"${kw.keyword}" (${kw.matchType}) in ${kw.campaignName}${kw.adGroupName ? ` → ${kw.adGroupName}` : ''} burned $${kw.cost.toFixed(2)} across ${kw.clicks} clicks ($${kw.avgCpc.toFixed(2)} avg CPC) with zero conversions.`,
      recommendedAction:
        kw.matchType.toLowerCase().includes('broad')
          ? `Pause the Broad Match keyword "${kw.keyword}" (or shift to Phrase/Exact) and mine its Search Terms for negatives.`
          : `Pause "${kw.keyword}" via Google Ads Editor or check conversion tracking & landing page relevance.`,
      entityName: kw.keyword,
      estimatedMonthlyImpact: Number(kw.cost.toFixed(2)),
      metricValue: kw.cost,
    });
  }

  // 4. Warning: High-CPA Keywords (> 1.5x Target CPA)
  const highCpaKeywords = activeKeywords
    .filter(
      (k) =>
        k.conversions > 0 &&
        k.costPerConversion !== null &&
        k.costPerConversion > targetCpa * 1.5 &&
        k.cost >= targetCpa * 2
    )
    .sort((a, b) => b.cost - a.cost)
    .slice(0, 5);

  for (const kw of highCpaKeywords) {
    const excessSpend = Math.max(0, kw.cost - kw.conversions * targetCpa);
    findings.push({
      severity: 'warning',
      category: 'keyword_cpa',
      title: `High CPA ($${kw.costPerConversion!.toFixed(2)}) on "${kw.keyword}"`,
      description: `"${kw.keyword}" (${kw.matchType}) generated ${kw.conversions} conv. at $${kw.costPerConversion!.toFixed(2)} CPA vs. your $${targetCpa.toFixed(0)} target ($${kw.cost.toFixed(2)} spend).`,
      recommendedAction: `Lower bids/tCPA ceiling on "${kw.keyword}", tighten match type, or prune off-intent search terms under ${kw.adGroupName || kw.campaignName}.`,
      entityName: kw.keyword,
      estimatedMonthlyImpact: Number(excessSpend.toFixed(2)),
      metricValue: kw.costPerConversion,
    });
  }

  // 5. Opportunity: High-QS Scaling Winners (QS >= 8 + On-Target CPA)
  const scalingWinners = activeKeywords
    .filter(
      (k) =>
        k.qualityScore !== null &&
        k.qualityScore >= 8 &&
        k.conversions >= 2 &&
        k.costPerConversion !== null &&
        k.costPerConversion <= targetCpa
    )
    .sort((a, b) => b.conversions - a.conversions)
    .slice(0, 5);

  for (const kw of scalingWinners) {
    const lostRankNote =
      kw.searchLostIsRank !== null && kw.searchLostIsRank > 15
        ? ` Losing ${kw.searchLostIsRank.toFixed(0)}% Search IS to Rank.`
        : '';

    findings.push({
      severity: 'opportunity',
      category: 'keyword_winner',
      title: `High-QS Winner (${kw.qualityScore}/10): "${kw.keyword}" at $${kw.costPerConversion!.toFixed(2)} CPA`,
      description: `"${kw.keyword}" (${kw.matchType}) delivered ${kw.conversions} conversions at $${kw.costPerConversion!.toFixed(2)} CPA (target $${targetCpa.toFixed(0)}) with Quality Score ${kw.qualityScore}/10.${lostRankNote}`,
      recommendedAction: `Protect impression share on "${kw.keyword}"—raise bids/budget if capped or isolate into an Exact Match hero ad group.`,
      entityName: kw.keyword,
      estimatedMonthlyImpact: Number((kw.cost * 0.35).toFixed(2)),
      metricValue: kw.qualityScore,
    });
  }

  return findings;
}