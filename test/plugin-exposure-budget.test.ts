import { expect, it } from 'vitest';
import type { Tool } from '@modelcontextprotocol/client';
import { pluginExposure } from '../src/main/plugins/exposure.js';

const tool = (name: string, size = 100): Tool => ({
  name, description: 'x'.repeat(size), inputSchema: { type: 'object' },
});

it('keeps the historical default limit but admits explicitly expanded large catalogs', () => {
  const big = Array.from({ length: 170 }, (_, i) => tool('rea_' + i, 10_000));
  const source = [{ id: 'rea', name: 'REA', enabled: true, tools: big, disabledTools: [] }];
  const standard = pluginExposure(source);
  expect(standard.tools.length).toBeLessThan(170);
  expect(standard.issues.get('rea')?.size).toBeGreaterThan(0);
  const expanded = pluginExposure(source, { maxTools: 256, schemaBytes: 3 * 1024 * 1024 });
  expect(expanded.tools).toHaveLength(170);
  expect(expanded.owners.get('rea_169')).toBe('rea');
});

it('round-robins a shared schema budget so a very large first plugin cannot starve another', () => {
  const sources = [
    { id: 'painting', name: 'PaintPilot', enabled: true,
      tools: Array.from({ length: 50 }, (_, i) => tool('paint_' + i, 9_000)), disabledTools: [] },
    { id: 'rea', name: 'REA', enabled: true, tools: Array.from({ length: 50 }, (_, i) => tool('rea_' + i, 9_000)), disabledTools: [] },
  ];
  const projection = pluginExposure(sources, { maxTools: 100, schemaBytes: 100_000 });
  expect(projection.tools.length).toBeGreaterThan(0);
  expect(projection.tools.some(row => row.name.startsWith('paint_'))).toBe(true);
  expect(projection.tools.some(row => row.name.startsWith('rea_'))).toBe(true);
  expect(projection.tools.slice(0, 4).map(row => row.name))
    .toEqual(['paint_0', 'rea_0', 'paint_1', 'rea_1']);
});
