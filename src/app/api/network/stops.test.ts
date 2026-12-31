import { describe, expect, it } from 'vitest';
import { NextRequest } from 'next/server';
import { GET } from './stops';

const callStops = (params: string) => GET(new NextRequest('http://localhost/api/network?' + params));

describe('Lightweight stops handler', () => {
  it('validates viewport bounds and prioritizes major stops at lower zoom', async () => {
    expect((await callStops('resource=nearby-stops&south=22.3&north=22.2&west=114.1&east=114.2')).status).toBe(400);
    const majorRes = await callStops('resource=nearby-stops&south=22.275&north=22.325&west=114.15&east=114.19&zoom=14&lang=en');
    expect(majorRes.status).toBe(200);
    expect(majorRes.headers.get('Cache-Control')).toBe('public, max-age=3600');
    const majorPayload = await majorRes.json() as { data: { mode: string }[] };
    expect(majorPayload.data.length).toBeGreaterThan(0);
    expect(majorPayload.data.every(stop => !['BUS', 'MINIBUS'].includes(stop.mode))).toBe(true);
  });

  it('searches stops by code or normalized name and rejects overly long queries', async () => {
    expect((await callStops('resource=stops&q=' + 'a'.repeat(121))).status).toBe(400);
    const res = await callStops('resource=stops&q=Central%20Station&limit=10');
    expect(res.status).toBe(200);
    const payload = await res.json() as { data: { mode: string; nameEn: string }[]; total: number };
    expect(payload.total).toBeGreaterThan(0);
    expect(payload.data.length).toBeLessThanOrEqual(10);
    expect(payload.data.some(stop => stop.mode === 'SUBWAY' && stop.nameEn === 'Central')).toBe(true);
  });
});
