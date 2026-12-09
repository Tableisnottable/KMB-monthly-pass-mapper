import { NextRequest, NextResponse } from 'next/server';
import { searchTimetableRouteGroups, searchTimetableRoutes } from '../../../data/timetableCatalog';
import { operatorInfo } from '../../../data/transportOperators';
import { residentsOperator } from '../../../data/residentsServices';

/** Route-number lookup only needs the catalogue, without the routing graph or fares. */
export function catalogueResponse(params: URLSearchParams) {
  const query = (params.get('q') ?? '').trim().toLowerCase();
  if (query.length > 120) return NextResponse.json({ error: 'Query is too long.' }, { status: 400 });
  const search = params.get('group') === '1' ? searchTimetableRouteGroups : searchTimetableRoutes;
  const data = search(query, params.get('operator'), params.get('mode'))
    .filter(route => params.get('exact') !== '1' || route.number.toLowerCase() === query && route.operator !== 'RESIDENTS');
  const limit = Math.min(500, Math.max(1, Number(params.get('limit')) || 50));
  const offset = Math.max(0, Math.floor(Number(params.get('offset')) || 0));
  return NextResponse.json({ data: data.slice(offset, offset + limit).map(route => ({ ...route,
    company: route.operator === 'RESIDENTS' ? residentsOperator : operatorInfo(route.operator),
  })), total: data.length, hasMore: offset + limit < data.length }, { headers: { 'Cache-Control': 'public, max-age=3600' } });
}

export function GET(request: NextRequest) { return catalogueResponse(request.nextUrl.searchParams); }
