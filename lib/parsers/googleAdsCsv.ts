export type GoogleAdsReportType = 'campaigns' | 'search_terms' | 'keywords';

export interface ParsedCampaignRow {
  accountName?: string | null;
  customerId?: string | null;
  campaignName: string;
  campaignStatus: string;
  campaignType: string;
  impressions: number;
  clicks: number;
  ctr: number;
  avgCpc: number;
  cost: number;
  conversions: number;
  costPerConversion: number | null;
  conversionRate: number;
  conversionValue: number;
  roas: number | null;
  searchImprShare: number | null;
  searchLostIsBudget: number | null;
  searchLostIsRank: number | null;
}

export interface ParsedSearchTermRow {
  accountName?: string | null;
  customerId?: string | null;
  searchTerm: string;
  matchType: string;
  addedExcluded: string;
  campaignName: string;
  adGroupName: string;
  impressions: number;
  clicks: number;
  ctr: number;
  avgCpc: number;
  cost: number;
  conversions: number;
  costPerConversion: number | null;
  conversionRate: number;
  conversionValue: number;
}

export interface ParsedKeywordRow {
  accountName?: string | null;
  customerId?: string | null;
  keyword: string;
  matchType: string;
  keywordStatus: string;
  campaignName: string;
  adGroupName: string;
  qualityScore: number | null;
  expCtr: string | null;
  adRelevance: string | null;
  landingPageExp: string | null;
  impressions: number;
  clicks: number;
  ctr: number;
  avgCpc: number;
  cost: number;
  conversions: number;
  costPerConversion: number | null;
  conversionRate: number;
  conversionValue: number;
  searchImprShare: number | null;
  searchLostIsRank: number | null;
}

export interface DetectedMccAccount {
  key: string;
  accountName: string;
  customerId: string;
  rowCount: number;
  totalCost: number;
  totalConversions: number;
}

export interface ParsedGoogleAdsReport {
  reportType: GoogleAdsReportType;
  reportTitle: string | null;
  dateRangeLabel: string | null;
  isMccReport: boolean;
  detectedAccounts: DetectedMccAccount[];
  rowCount: number;
  skippedSummaryRows: number;
  campaigns: ParsedCampaignRow[];
  searchTerms: ParsedSearchTermRow[];
  keywords: ParsedKeywordRow[];
  totals: {
    impressions: number;
    clicks: number;
    cost: number;
    conversions: number;
    conversionValue: number;
  };
}

export function normalizeCustomerId(raw: string | undefined | null): string {
  if (!raw) return '';
  const cleaned = raw.trim();
  if (!cleaned || cleaned === '--' || cleaned.toLowerCase() === 'n/a') return '';
  const digits = cleaned.replace(/\D/g, '');
  if (digits.length === 10) {
    return `${digits.slice(0, 3)}-${digits.slice(3, 6)}-${digits.slice(6)}`;
  }
  return cleaned;
}

export function makeMccAccountKey(
  customerId: string | null | undefined,
  accountName: string | null | undefined
): string {
  const cidDigits = (customerId ?? '').replace(/\D/g, '');
  if (cidDigits.length >= 6) return `cid:${cidDigits}`;
  return `name:${(accountName ?? '').trim().toLowerCase()}`;
}

function normalizeHeader(header: string): string {
  return header
    .replace(/^\uFEFF/, '')
    .trim()
    .toLowerCase()
    .replace(/\s+/g, ' ');
}

function parseDelimitedLine(line: string, delimiter: string): string[] {
  const fields: string[] = [];
  let current = '';
  let inQuotes = false;

  for (let i = 0; i < line.length; i++) {
    const ch = line[i];

    if (inQuotes) {
      if (ch === '"') {
        if (line[i + 1] === '"') {
          current += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        current += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === delimiter) {
      fields.push(current.trim());
      current = '';
    } else {
      current += ch;
    }
  }

  fields.push(current.trim());
  return fields;
}

function detectDelimiter(sampleLine: string): string {
  const tabs = (sampleLine.match(/\t/g) || []).length;
  const commas = (sampleLine.match(/,/g) || []).length;
  return tabs > commas ? '\t' : ',';
}

function parseNumber(raw: string | undefined): number {
  if (!raw) return 0;
  const cleaned = raw.trim();
  if (!cleaned || cleaned === '--' || cleaned.toLowerCase() === 'n/a') return 0;
  const stripped = cleaned.replace(/[^0-9.-]/g, '');
  const num = Number.parseFloat(stripped);
  return Number.isFinite(num) ? num : 0;
}

function parseNullablePercent(raw: string | undefined): number | null {
  if (!raw) return null;
  const cleaned = raw.trim();
  if (!cleaned || cleaned === '--' || cleaned.toLowerCase() === 'n/a') return null;
  if (cleaned.startsWith('<')) return 9.9;
  if (cleaned.startsWith('>')) return 90.1;
  const stripped = cleaned.replace(/[^0-9.-]/g, '');
  const num = Number.parseFloat(stripped);
  return Number.isFinite(num) ? num : null;
}

function parseQualityScore(raw: string | undefined): number | null {
  if (!raw) return null;
  const cleaned = raw.trim();
  if (!cleaned || cleaned === '--' || cleaned === '-' || cleaned.toLowerCase() === 'n/a') {
    return null;
  }
  const match = cleaned.match(/(\d+(?:\.\d+)?)/);
  if (!match) return null;
  const score = Math.round(Number.parseFloat(match[1]));
  return score >= 1 && score <= 10 ? score : null;
}

function parseQsComponent(raw: string | undefined): string | null {
  if (!raw) return null;
  const cleaned = raw.trim();
  if (!cleaned || cleaned === '--' || cleaned === '-' || cleaned.toLowerCase() === 'n/a') {
    return null;
  }
  const lower = cleaned.toLowerCase();
  if (lower.includes('below')) return 'Below average';
  if (lower.includes('above')) return 'Above average';
  if (lower.includes('average')) return 'Average';
  return cleaned;
}

function findExactColumnIndex(headers: string[], candidates: string[]): number {
  for (const candidate of candidates) {
    const idx = headers.indexOf(candidate);
    if (idx !== -1) return idx;
  }
  return -1;
}

function findColumnIndex(headers: string[], candidates: string[]): number {
  const exact = findExactColumnIndex(headers, candidates);
  if (exact !== -1) return exact;
  for (const candidate of candidates) {
    const partial = headers.findIndex((h) => h.startsWith(candidate));
    if (partial !== -1) return partial;
  }
  return -1;
}

function isSummaryRow(cell: string | undefined): boolean {
  if (!cell) return false;
  const val = cell.trim().toLowerCase();
  return (
    val.startsWith('total:') ||
    val === 'total' ||
    val.startsWith('total -') ||
    val.startsWith('summary')
  );
}

export function parseGoogleAdsCsv(rawText: string): ParsedGoogleAdsReport {
  const cleanText = rawText.replace(/^\uFEFF/, '');
  const rawLines = cleanText
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0);

  if (rawLines.length < 2) {
    throw new Error(
      'CSV appears empty. Export a Campaigns, Search Terms, or Search Keywords report from Google Ads.'
    );
  }

  let headerRowIndex = -1;
  let delimiter = ',';
  let normalizedHeaders: string[] = [];

  for (let i = 0; i < Math.min(rawLines.length, 10); i++) {
    const candidateDelimiter = detectDelimiter(rawLines[i]);
    const cols = parseDelimitedLine(rawLines[i], candidateDelimiter).map(normalizeHeader);
    const hasEntityCol =
      cols.includes('campaign') ||
      cols.includes('search term') ||
      cols.includes('keyword') ||
      cols.includes('search keyword');
    const hasMetrics =
      cols.some((c) => c.startsWith('cost')) ||
      cols.includes('clicks') ||
      cols.includes('impr.') ||
      cols.includes('impressions') ||
      cols.some((c) => c.startsWith('quality score'));

    if (hasEntityCol && hasMetrics) {
      headerRowIndex = i;
      delimiter = candidateDelimiter;
      normalizedHeaders = cols;
      break;
    }
  }

  if (headerRowIndex === -1) {
    throw new Error(
      'Could not find Google Ads headers. Expected "Campaign", "Search term", or "Keyword" along with "Cost", "Clicks", and "Impr.".'
    );
  }

  const reportTitle = headerRowIndex >= 1 ? rawLines[0].replace(/^"|"$/g, '') : null;
  const dateRangeLabel = headerRowIndex >= 2 ? rawLines[1].replace(/^"|"$/g, '') : null;

  // Always check Search Term before Keyword (Search Term reports can include a matched Keyword column)
  const isSearchTerms = normalizedHeaders.includes('search term');
  const isKeywords =
    !isSearchTerms &&
    (normalizedHeaders.includes('keyword') || normalizedHeaders.includes('search keyword'));

  const reportType: GoogleAdsReportType = isSearchTerms
    ? 'search_terms'
    : isKeywords
      ? 'keywords'
      : 'campaigns';

  const col = {
    accountName: findExactColumnIndex(normalizedHeaders, [
      'account name',
      'account',
      'client name',
      'account descriptive name',
    ]),
    customerId: findExactColumnIndex(normalizedHeaders, [
      'customer id',
      'account id',
      'client customer id',
      'external customer id',
    ]),
    campaign: findColumnIndex(normalizedHeaders, ['campaign']),
    campaignStatus: findColumnIndex(normalizedHeaders, ['campaign status', 'status']),
    campaignType: findColumnIndex(normalizedHeaders, ['campaign type', 'type']),
    searchTerm: findColumnIndex(normalizedHeaders, ['search term']),
    keyword: findExactColumnIndex(normalizedHeaders, ['search keyword', 'keyword']),
    keywordStatus: findExactColumnIndex(normalizedHeaders, ['keyword status', 'status']),
    matchType: findColumnIndex(normalizedHeaders, [
      'search terms match type',
      'search term match type',
      'keyword match type',
      'match type',
    ]),
    addedExcluded: findColumnIndex(normalizedHeaders, ['added/excluded', 'added / excluded']),
    adGroup: findColumnIndex(normalizedHeaders, ['ad group']),
    qualityScore: findColumnIndex(normalizedHeaders, ['quality score', 'quality score (hist.)']),
    expCtr: findColumnIndex(normalizedHeaders, ['exp. ctr', 'expected ctr', 'exp. ctr (hist.)']),
    adRelevance: findColumnIndex(normalizedHeaders, ['ad relevance', 'ad relevance (hist.)']),
    landingPageExp: findColumnIndex(normalizedHeaders, [
      'landing page exp.',
      'landing page experience',
      'landing page exp. (hist.)',
    ]),
    impressions: findColumnIndex(normalizedHeaders, ['impr.', 'impressions']),
    clicks: findColumnIndex(normalizedHeaders, ['clicks']),
    ctr: findColumnIndex(normalizedHeaders, ['ctr']),
    avgCpc: findColumnIndex(normalizedHeaders, ['avg. cpc', 'avg cpc']),
    cost: findColumnIndex(normalizedHeaders, ['cost', 'cost (usd)']),
    conversions: findColumnIndex(normalizedHeaders, ['conversions', 'conv.']),
    costPerConv: findColumnIndex(normalizedHeaders, ['cost / conv.', 'cost/conv.', 'cost / conv']),
    convRate: findColumnIndex(normalizedHeaders, ['conv. rate', 'conversion rate', 'all conv. rate']),
    convValue: findColumnIndex(normalizedHeaders, [
      'conv. value',
      'conversion value',
      'all conv. value',
    ]),
    searchImprShare: findColumnIndex(normalizedHeaders, ['search impr. share']),
    searchLostIsBudget: findColumnIndex(normalizedHeaders, [
      'search lost is (budget)',
      'search lost abs. top is (budget)',
    ]),
    searchLostIsRank: findColumnIndex(normalizedHeaders, ['search lost is (rank)']),
  };

  const hasMccColumns = col.accountName !== -1 || col.customerId !== -1;
  const detectedAccountMap = new Map<string, DetectedMccAccount>();

  const campaigns: ParsedCampaignRow[] = [];
  const searchTerms: ParsedSearchTermRow[] = [];
  const keywords: ParsedKeywordRow[] = [];
  let skippedSummaryRows = 0;

  const totals = {
    impressions: 0,
    clicks: 0,
    cost: 0,
    conversions: 0,
    conversionValue: 0,
  };

  for (let i = headerRowIndex + 1; i < rawLines.length; i++) {
    const cells = parseDelimitedLine(rawLines[i], delimiter);
    if (cells.every((c) => !c)) continue;

    const get = (idx: number) => (idx >= 0 ? cells[idx] : undefined);

    if (
      isSummaryRow(cells[0]) ||
      isSummaryRow(get(col.accountName)) ||
      isSummaryRow(get(col.campaign)) ||
      isSummaryRow(get(col.searchTerm)) ||
      isSummaryRow(get(col.keyword))
    ) {
      skippedSummaryRows++;
      continue;
    }

    const rawAccountName = (get(col.accountName) ?? '').trim();
    const accountName = rawAccountName && rawAccountName !== '--' ? rawAccountName : null;
    const customerId = normalizeCustomerId(get(col.customerId)) || null;

    const impressions = Math.round(parseNumber(get(col.impressions)));
    const clicks = Math.round(parseNumber(get(col.clicks)));
    const cost = Number(parseNumber(get(col.cost)).toFixed(2));
    const conversions = Number(parseNumber(get(col.conversions)).toFixed(2));
    const conversionValue = Number(parseNumber(get(col.convValue)).toFixed(2));

    const parsedCtr = parseNullablePercent(get(col.ctr));
    const ctr = parsedCtr ?? (impressions > 0 ? Number(((clicks / impressions) * 100).toFixed(2)) : 0);

    const parsedAvgCpc = parseNumber(get(col.avgCpc));
    const avgCpc = parsedAvgCpc > 0 ? parsedAvgCpc : clicks > 0 ? Number((cost / clicks).toFixed(2)) : 0;

    const parsedConvRate = parseNullablePercent(get(col.convRate));
    const conversionRate =
      parsedConvRate ?? (clicks > 0 ? Number(((conversions / clicks) * 100).toFixed(2)) : 0);

    const parsedCpa = parseNumber(get(col.costPerConv));
    const costPerConversion =
      conversions > 0 ? (parsedCpa > 0 ? parsedCpa : Number((cost / conversions).toFixed(2))) : null;

    if (reportType === 'search_terms') {
      const searchTerm = (get(col.searchTerm) ?? '').trim();
      if (!searchTerm) {
        skippedSummaryRows++;
        continue;
      }

      const rawAdGroup = (get(col.adGroup) ?? '').trim();
      const adGroupName = !rawAdGroup || rawAdGroup === '--' ? '' : rawAdGroup;

      searchTerms.push({
        accountName,
        customerId,
        searchTerm,
        matchType: (get(col.matchType) ?? 'Unknown').trim() || 'Unknown',
        addedExcluded: (get(col.addedExcluded) ?? 'None').trim() || 'None',
        campaignName: (get(col.campaign) ?? 'Unknown Campaign').trim(),
        adGroupName,
        impressions,
        clicks,
        ctr,
        avgCpc,
        cost,
        conversions,
        costPerConversion,
        conversionRate,
        conversionValue,
      });
    } else if (reportType === 'keywords') {
      const keyword = (get(col.keyword) ?? '').trim();
      if (!keyword || keyword === '--') {
        skippedSummaryRows++;
        continue;
      }

      const rawAdGroup = (get(col.adGroup) ?? '').trim();
      const adGroupName = !rawAdGroup || rawAdGroup === '--' ? '' : rawAdGroup;

      keywords.push({
        accountName,
        customerId,
        keyword,
        matchType: (get(col.matchType) ?? 'Unknown').trim() || 'Unknown',
        keywordStatus: (get(col.keywordStatus) ?? 'Enabled').trim() || 'Enabled',
        campaignName: (get(col.campaign) ?? 'Unknown Campaign').trim(),
        adGroupName,
        qualityScore: parseQualityScore(get(col.qualityScore)),
        expCtr: parseQsComponent(get(col.expCtr)),
        adRelevance: parseQsComponent(get(col.adRelevance)),
        landingPageExp: parseQsComponent(get(col.landingPageExp)),
        impressions,
        clicks,
        ctr,
        avgCpc,
        cost,
        conversions,
        costPerConversion,
        conversionRate,
        conversionValue,
        searchImprShare: parseNullablePercent(get(col.searchImprShare)),
        searchLostIsRank: parseNullablePercent(get(col.searchLostIsRank)),
      });
    } else {
      const campaignName = (get(col.campaign) ?? '').trim();
      if (!campaignName) {
        skippedSummaryRows++;
        continue;
      }

      const roas = cost > 0 && conversionValue > 0 ? Number((conversionValue / cost).toFixed(2)) : null;

      campaigns.push({
        accountName,
        customerId,
        campaignName,
        campaignStatus: (get(col.campaignStatus) ?? 'Unknown').trim(),
        campaignType: (get(col.campaignType) ?? 'Unknown').trim(),
        impressions,
        clicks,
        ctr,
        avgCpc,
        cost,
        conversions,
        costPerConversion,
        conversionRate,
        conversionValue,
        roas,
        searchImprShare: parseNullablePercent(get(col.searchImprShare)),
        searchLostIsBudget: parseNullablePercent(get(col.searchLostIsBudget)),
        searchLostIsRank: parseNullablePercent(get(col.searchLostIsRank)),
      });
    }

    totals.impressions += impressions;
    totals.clicks += clicks;
    totals.cost = Number((totals.cost + cost).toFixed(2));
    totals.conversions = Number((totals.conversions + conversions).toFixed(2));
    totals.conversionValue = Number((totals.conversionValue + conversionValue).toFixed(2));

    if (hasMccColumns && (accountName || customerId)) {
      const key = makeMccAccountKey(customerId, accountName);
      const existing = detectedAccountMap.get(key) ?? {
        key,
        accountName: accountName || `Account ${customerId}`,
        customerId: customerId || '',
        rowCount: 0,
        totalCost: 0,
        totalConversions: 0,
      };
      if (!existing.accountName && accountName) existing.accountName = accountName;
      if (!existing.customerId && customerId) existing.customerId = customerId;
      existing.rowCount += 1;
      existing.totalCost = Number((existing.totalCost + cost).toFixed(2));
      existing.totalConversions = Number((existing.totalConversions + conversions).toFixed(2));
      detectedAccountMap.set(key, existing);
    }
  }

  const detectedAccounts = Array.from(detectedAccountMap.values()).sort(
    (a, b) => b.totalCost - a.totalCost
  );

  const rowCount =
    reportType === 'campaigns'
      ? campaigns.length
      : reportType === 'search_terms'
        ? searchTerms.length
        : keywords.length;

  return {
    reportType,
    reportTitle,
    dateRangeLabel,
    isMccReport: hasMccColumns && detectedAccounts.length > 0,
    detectedAccounts,
    rowCount,
    skippedSummaryRows,
    campaigns,
    searchTerms,
    keywords,
    totals,
  };
}