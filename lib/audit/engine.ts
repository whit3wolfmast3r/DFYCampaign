import type {
  ParsedCampaignRow,
  ParsedGoogleAdsReport,
  ParsedSearchTermRow,
} from '@/lib/parsers/googleAdsCsv';

export type FindingSeverity = 'critical' | 'warning' | 'opportunity';

export type FindingCategory =
  | 'wasted_spend'
  | 'ngram_waste'
  | 'match_type_bleed'
  | 'tracking_alert'
  | 'cpa_spike'
  | 'budget_scale'
  | 'rank_loss'
  | 'ctr_relevance'
  | 'landing_page'
  | 'keyword_promotion'
  | 'budget_pacing';

export interface AccountAuditContext {
  accountName: string;
  monthlyBudget: number;
  targetCpa: number;
  targetRoas?: number | null;
}

export interface GeneratedAuditFinding {
  severity: FindingSeverity;
  category: FindingCategory;
  title: string;
  description: string;
  recommendedAction: string;
  entityName: string;
  estimatedMonthlyImpact: number;
  metricValue: string;
}

const STOPWORDS = new Set([
  'a', 'an', 'and', 'are', 'as', 'at', 'be', 'by', 'for', 'from', 'how',
  'i', 'in', 'is', 'it', 'me', 'my', 'near', 'of', 'on', 'or', 'that',
  'the', 'this', 'to', 'vs', 'what', 'where', 'who', 'with', 'you',
]);

function formatMoney(amount: number): string {
  return `$${amount.toLocaleString('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

function isPausedOrRemoved(status: string): boolean {
  const s = status.toLowerCase();
  return s.includes('paused') || s.includes('removed') || s.includes('ended');
}

function sortFindings(findings: GeneratedAuditFinding[]): GeneratedAuditFinding[] {
  const severityRank: Record<FindingSeverity, number> = {
    critical: 0,
    warning: 1,
    opportunity: 2,
  };

  return [...findings].sort((a, b) => {
    if (severityRank[a.severity] !== severityRank[b.severity]) {
      return severityRank[a.severity] - severityRank[b.severity];
    }
    return b.estimatedMonthlyImpact - a.estimatedMonthlyImpact;
  });
}

export function auditCampaigns(
  campaigns: ParsedCampaignRow[],
  ctx: AccountAuditContext,
  totalCost: number
): GeneratedAuditFinding[] {
  const findings: GeneratedAuditFinding[] = [];
  const targetCpa = ctx.targetCpa > 0 ? ctx.targetCpa : 75;
  const targetRoas = ctx.targetRoas && ctx.targetRoas > 0 ? ctx.targetRoas : 3.0;

  if (ctx.monthlyBudget > 0 && totalCost > 0) {
    const pacingPct = (totalCost / ctx.monthlyBudget) * 100;
    if (pacingPct > 108) {
      const overspend = Number((totalCost - ctx.monthlyBudget).toFixed(2));
      findings.push({
        severity: 'critical',
        category: 'budget_pacing',
        title: `Account over monthly budget (${pacingPct.toFixed(0)}%)`,
        description: `Imported campaign spend (${formatMoney(totalCost)}) exceeds the ${formatMoney(ctx.monthlyBudget)} monthly budget by ${formatMoney(overspend)}.`,
        recommendedAction:
          'Trim daily budgets on highest-CPA campaigns first or shift funds from low-intent ad groups to protect monthly margin.',
        entityName: ctx.accountName,
        estimatedMonthlyImpact: overspend,
        metricValue: `${pacingPct.toFixed(0)}% paced`,
      });
    } else if (pacingPct < 65 && totalCost >= 100) {
      const unspent = Number((ctx.monthlyBudget - totalCost).toFixed(2));
      findings.push({
        severity: 'opportunity',
        category: 'budget_pacing',
        title: `Account under-pacing budget (${pacingPct.toFixed(0)}%)`,
        description: `Only ${formatMoney(totalCost)} of the ${formatMoney(ctx.monthlyBudget)} monthly budget is utilized, leaving ${formatMoney(unspent)} unspent.`,
        recommendedAction:
          'Check for overly restrictive tCPA/tROAS bid caps, narrow geo radiuses, or paused ad groups limiting volume.',
        entityName: ctx.accountName,
        estimatedMonthlyImpact: unspent,
        metricValue: `${pacingPct.toFixed(0)}% paced`,
      });
    }
  }

  for (const c of campaigns) {
    const isSearch = c.campaignType.toLowerCase().includes('search');
    const paused = isPausedOrRemoved(c.campaignStatus);

    const zeroConvThreshold = Math.max(targetCpa * 1.5, 100);
    if (c.cost >= zeroConvThreshold && c.conversions === 0) {
      findings.push({
        severity: 'critical',
        category: 'tracking_alert',
        title: `Zero conversions after ${formatMoney(c.cost)} spend`,
        description: `Campaign "${c.campaignName}" generated ${c.clicks.toLocaleString()} clicks and ${formatMoney(c.cost)} in spend with 0 recorded conversions.`,
        recommendedAction:
          'Verify GTM/GA4 conversion tag firing immediately, inspect Search Terms for irrelevant queries, and pause bleeders until tracking is confirmed.',
        entityName: c.campaignName,
        estimatedMonthlyImpact: c.cost,
        metricValue: `${formatMoney(c.cost)} / 0 conv`,
      });
    }

    if (c.conversions > 0 && c.costPerConversion !== null && c.costPerConversion > targetCpa * 1.25) {
      const overageRatio = c.costPerConversion / targetCpa;
      const excessSpend = Number(((c.costPerConversion - targetCpa) * c.conversions).toFixed(2));
      findings.push({
        severity: overageRatio >= 1.5 ? 'critical' : 'warning',
        category: 'cpa_spike',
        title: `CPA is ${Math.round((overageRatio - 1) * 100)}% above target`,
        description: `"${c.campaignName}" is converting at ${formatMoney(c.costPerConversion)} CPA across ${c.conversions} conversions vs. the ${formatMoney(targetCpa)} target.`,
        recommendedAction:
          'Tighten match types, add negatives from the Search Terms report, segment by device/location, and tighten tCPA or pause high-cost ad groups.',
        entityName: c.campaignName,
        estimatedMonthlyImpact: excessSpend,
        metricValue: `${formatMoney(c.costPerConversion)} CPA`,
      });
    }

    const isHealthyCpa =
      c.conversions > 0 && c.costPerConversion !== null && c.costPerConversion <= targetCpa * 1.15;
    const isHealthyRoas = c.roas !== null && c.roas >= targetRoas;

    if (!paused && c.searchLostIsBudget !== null && c.searchLostIsBudget >= 15 && (isHealthyCpa || isHealthyRoas)) {
      const potentialExtraSpend = Number(
        (c.cost * (c.searchLostIsBudget / Math.max(100 - c.searchLostIsBudget, 15))).toFixed(2)
      );
      findings.push({
        severity: 'opportunity',
        category: 'budget_scale',
        title: `Winning campaign losing ${c.searchLostIsBudget.toFixed(1)}% IS to budget`,
        description: `"${c.campaignName}" is hitting efficiency goals (${c.costPerConversion ? `${formatMoney(c.costPerConversion)} CPA` : `${c.roas}x ROAS`}) but missing ${c.searchLostIsBudget.toFixed(1)}% of eligible search auctions due to budget caps.`,
        recommendedAction:
          'Increase daily budget or reallocate spend from over-target campaigns to capture high-intent demand.',
        entityName: c.campaignName,
        estimatedMonthlyImpact: potentialExtraSpend,
        metricValue: `${c.searchLostIsBudget.toFixed(1)}% Lost IS (Budget)`,
      });
    }

    if (!paused && c.searchLostIsRank !== null && c.searchLostIsRank >= 30 && c.cost >= 50) {
      findings.push({
        severity: 'warning',
        category: 'rank_loss',
        title: `Losing ${c.searchLostIsRank.toFixed(1)}% impression share to Ad Rank`,
        description: `"${c.campaignName}" is missing ${c.searchLostIsRank.toFixed(1)}% of auctions because of low Ad Rank (Quality Score, ad relevance, or conservative bids).`,
        recommendedAction:
          'Audit keyword Quality Scores, improve RSA headline-to-keyword relevance, add sitelink/callout assets, and check landing page speed before raising bids.',
        entityName: c.campaignName,
        estimatedMonthlyImpact: Number((c.cost * 0.25).toFixed(2)),
        metricValue: `${c.searchLostIsRank.toFixed(1)}% Lost IS (Rank)`,
      });
    }

    if (isSearch && c.impressions >= 500 && c.ctr > 0 && c.ctr < 2.5) {
      findings.push({
        severity: 'warning',
        category: 'ctr_relevance',
        title: `Low Search CTR (${c.ctr.toFixed(2)}%) dragging Quality Score`,
        description: `"${c.campaignName}" has ${c.impressions.toLocaleString()} impressions with a ${c.ctr.toFixed(2)}% CTR (below the 2.5% Search benchmark).`,
        recommendedAction:
          'Split broad ad groups into tighter themes, pin core keywords into Headline 1/2, and exclude off-intent queries.',
        entityName: c.campaignName,
        estimatedMonthlyImpact: Number((c.cost * 0.15).toFixed(2)),
        metricValue: `${c.ctr.toFixed(2)}% CTR`,
      });
    }

    if (c.clicks >= 40 && c.ctr >= 2.5 && c.conversionRate > 0 && c.conversionRate < 2.0) {
      findings.push({
        severity: 'warning',
        category: 'landing_page',
        title: `Strong clicks but low conversion rate (${c.conversionRate.toFixed(2)}%)`,
        description: `"${c.campaignName}" earned ${c.clicks.toLocaleString()} clicks at ${c.ctr.toFixed(2)}% CTR, yet only ${c.conversionRate.toFixed(2)}% converted—pointing to post-click friction.`,
        recommendedAction:
          'Review Microsoft Clarity/GA4 recordings, verify mobile above-the-fold CTA and form friction, and align headline messaging with the ad copy.',
        entityName: c.campaignName,
        estimatedMonthlyImpact: Number((c.cost * 0.3).toFixed(2)),
        metricValue: `${c.conversionRate.toFixed(2)}% CVR`,
      });
    }
  }

  return sortFindings(findings);
}

export function auditSearchTerms(
  terms: ParsedSearchTermRow[],
  ctx: AccountAuditContext
): GeneratedAuditFinding[] {
  const findings: GeneratedAuditFinding[] = [];
  const targetCpa = ctx.targetCpa > 0 ? ctx.targetCpa : 75;
  const wasteSpendFloor = Math.min(Math.max(targetCpa * 0.2, 15), 40);

  let totalSpend = 0;
  let broadSpend = 0;
  let broadConv = 0;
  let broadCount = 0;
  let pmaxSpend = 0;
  let pmaxConv = 0;
  let pmaxCount = 0;

  const ngrams = new Map<
    string,
    { cost: number; clicks: number; impr: number; conv: number; queryCount: number }
  >();

  for (const t of terms) {
    totalSpend += t.cost;
    const matchLower = t.matchType.toLowerCase();
    const isExcluded = t.addedExcluded.toLowerCase().includes('excluded');
    const isAdded = t.addedExcluded.toLowerCase().includes('added');

    if (matchLower.includes('broad')) {
      broadSpend += t.cost;
      broadConv += t.conversions;
      broadCount++;
    } else if (matchLower.includes('performance max') || matchLower.includes('pmax')) {
      pmaxSpend += t.cost;
      pmaxConv += t.conversions;
      pmaxCount++;
    }

    // Aggregate 1-gram root tokens across non-excluded queries
    if (!isExcluded) {
      const tokens = Array.from(
        new Set(
          t.searchTerm
            .toLowerCase()
            .replace(/[^a-z0-9\s]/g, ' ')
            .split(/\s+/)
            .filter((w) => w.length >= 3 && !STOPWORDS.has(w))
        )
      );
      for (const token of tokens) {
        const cur = ngrams.get(token) ?? { cost: 0, clicks: 0, impr: 0, conv: 0, queryCount: 0 };
        cur.cost = Number((cur.cost + t.cost).toFixed(2));
        cur.clicks += t.clicks;
        cur.impr += t.impressions;
        cur.conv += t.conversions;
        cur.queryCount += 1;
        ngrams.set(token, cur);
      }
    }

    // 1. Wasted spend on non-added, non-excluded search terms (0 conversions)
    if (!isExcluded && !isAdded && t.conversions === 0 && (t.cost >= wasteSpendFloor || t.clicks >= 8)) {
      const locationNote = t.adGroupName ? ` (${t.adGroupName})` : '';
      findings.push({
        severity: t.cost >= targetCpa * 0.45 ? 'critical' : 'warning',
        category: 'wasted_spend',
        title: `Review negative keyword: "${t.searchTerm}"`,
        description: `Spent ${formatMoney(t.cost)} across ${t.clicks} ${t.clicks === 1 ? 'click' : 'clicks'} (${t.matchType}) in "${t.campaignName}"${locationNote} with 0 conversions.`,
        recommendedAction: `Add "${t.searchTerm}" as a Campaign Negative Exact or Negative Phrase keyword in "${t.campaignName}" if off-intent.`,
        entityName: t.searchTerm,
        estimatedMonthlyImpact: t.cost,
        metricValue: `${formatMoney(t.cost)} wasted`,
      });
    }

    // 2. High-CPA converting search term bleed
    if (
      !isExcluded &&
      t.conversions > 0 &&
      t.costPerConversion !== null &&
      t.cost >= targetCpa &&
      t.costPerConversion > targetCpa * 1.5
    ) {
      const excess = Number(((t.costPerConversion - targetCpa) * t.conversions).toFixed(2));
      findings.push({
        severity: 'warning',
        category: 'cpa_spike',
        title: `High-CPA search term: "${t.searchTerm}"`,
        description: `Converted ${t.conversions}x at ${formatMoney(t.costPerConversion)} CPA in "${t.campaignName}" (target: ${formatMoney(targetCpa)}).`,
        recommendedAction:
          'Check triggering keyword match type, isolate into a lower-bid ad group, or exclude if intent is weak.',
        entityName: t.searchTerm,
        estimatedMonthlyImpact: excess,
        metricValue: `${formatMoney(t.costPerConversion)} CPA`,
      });
    }

    // 3. Winning query promotion (converting search term not yet added as a keyword)
    if (
      !isAdded &&
      !isExcluded &&
      t.conversions >= 2 &&
      (t.costPerConversion === null || t.costPerConversion <= targetCpa * 1.15)
    ) {
      findings.push({
        severity: 'opportunity',
        category: 'keyword_promotion',
        title: `Promote winner to Exact Match: "${t.searchTerm}"`,
        description: `Drove ${t.conversions} conversions at ${t.costPerConversion ? formatMoney(t.costPerConversion) : '$0.00'} CPA via ${t.matchType} in "${t.campaignName}", but is not added as an explicit keyword.`,
        recommendedAction: `Add [${t.searchTerm}] as an Exact Match keyword in "${t.adGroupName || t.campaignName}" to control bids and tailor RSA headlines directly to this query.`,
        entityName: t.searchTerm,
        estimatedMonthlyImpact: Number((t.cost * 0.25).toFixed(2)),
        metricValue: `${t.conversions} conv @ ${t.costPerConversion ? formatMoney(t.costPerConversion) : '—'}`,
      });
    }

    // 4. High-impression, ultra-low-CTR query dragging Quality Score
    if (!isExcluded && t.conversions === 0 && t.impressions >= 250 && t.ctr < 1.5 && t.cost < wasteSpendFloor) {
      findings.push({
        severity: 'warning',
        category: 'ctr_relevance',
        title: `Irrelevant impression drag: "${t.searchTerm}"`,
        description: `Served ${t.impressions.toLocaleString()} impressions with only ${t.ctr.toFixed(2)}% CTR and 0 conversions in "${t.campaignName}".`,
        recommendedAction: `Review intent and add "${t.searchTerm}" as a negative keyword to stop diluting CTR and Quality Score.`,
        entityName: t.searchTerm,
        estimatedMonthlyImpact: t.cost,
        metricValue: `${t.impressions.toLocaleString()} impr / ${t.ctr.toFixed(2)}% CTR`,
      });
    }
  }

  // 5. Broad Match zero-conversion bleed check
  if (broadSpend >= Math.max(targetCpa, 75) && broadConv === 0) {
    const share = totalSpend > 0 ? Math.round((broadSpend / totalSpend) * 100) : 0;
    findings.push({
      severity: 'critical',
      category: 'match_type_bleed',
      title: `Broad Match burned ${formatMoney(broadSpend)} with 0 conversions`,
      description: `${broadCount.toLocaleString()} Broad Match search terms accounted for ${share}% of search-term spend with 0 recorded conversions.`,
      recommendedAction:
        'Shift core keywords to Phrase/Exact match until conversion tracking and volume stabilize, and mine N-Gram root themes below for account-level negatives.',
      entityName: 'Broad match',
      estimatedMonthlyImpact: Number(broadSpend.toFixed(2)),
      metricValue: `${formatMoney(broadSpend)} (${share}%)`,
    });
  }

  // 6. Performance Max search-term bleed check
  if (pmaxSpend >= Math.max(targetCpa, 75) && pmaxConv === 0) {
    const share = totalSpend > 0 ? Math.round((pmaxSpend / totalSpend) * 100) : 0;
    findings.push({
      severity: 'warning',
      category: 'match_type_bleed',
      title: `Performance Max queries burned ${formatMoney(pmaxSpend)} with 0 conversions`,
      description: `${pmaxCount.toLocaleString()} PMax search queries generated ${share}% of search-term spend with 0 recorded conversions.`,
      recommendedAction:
        'Apply campaign-level or account-level negative keywords for off-intent themes (e.g., adjacent services or competitor brands) and review search theme signals.',
      entityName: 'Performance Max',
      estimatedMonthlyImpact: Number(pmaxSpend.toFixed(2)),
      metricValue: `${formatMoney(pmaxSpend)} (${share}%)`,
    });
  }

  // 7. Top N-Gram root-word waste clusters (catches fragmented spend across many queries)
  const topWasteNgrams = Array.from(ngrams.entries())
    .filter(([, stats]) => stats.conv === 0 && stats.queryCount >= 3 && stats.cost >= 25)
    .sort((a, b) => b[1].cost - a[1].cost)
    .slice(0, 6);

  for (const [token, stats] of topWasteNgrams) {
    findings.push({
      severity: stats.cost >= targetCpa ? 'warning' : 'opportunity',
      category: 'ngram_waste',
      title: `N-Gram pattern: "${token}" (${stats.queryCount} queries, ${formatMoney(stats.cost)})`,
      description: `Root word "${token}" appeared across ${stats.queryCount} queries (${stats.impr.toLocaleString()} impr., ${stats.clicks} clicks) spending ${formatMoney(stats.cost)} with 0 conversions.`,
      recommendedAction: `If "${token}" is outside the client's core service, add "${token}" as a Campaign Negative Phrase to block all ${stats.queryCount}+ variations at once.`,
      entityName: token,
      estimatedMonthlyImpact: stats.cost,
      metricValue: `${stats.queryCount} terms · ${formatMoney(stats.cost)}`,
    });
  }

  return sortFindings(findings);
}

export function runGoogleAdsAudit(
  report: ParsedGoogleAdsReport,
  ctx: AccountAuditContext
): GeneratedAuditFinding[] {
  return report.reportType === 'campaigns'
    ? auditCampaigns(report.campaigns, ctx, report.totals.cost)
    : auditSearchTerms(report.searchTerms, ctx);
}