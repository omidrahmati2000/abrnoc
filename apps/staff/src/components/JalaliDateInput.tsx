'use client';
import { useState } from 'react';
import { ActionIcon, Button, Group, Popover, SimpleGrid, Text, UnstyledButton } from '@mantine/core';
import { IconCalendar, IconChevronLeft, IconChevronRight, IconX } from '@tabler/icons-react';
import { jalaaliMonthLength, toGregorian, toJalaali } from 'jalaali-js';

/**
 * A date picker in the Persian (Jalali) calendar: a field that shows the chosen date (۱۴۰۵/۰۹/۰۶) and opens a month grid (Saturday first),
 * with next/previous month, a year list, "today" and "clear". The rest of the app, the API and the database keep Gregorian `YYYY-MM-DD`;
 * `value` and `onChange` are Gregorian strings and an empty string means "no date" (only when `clearable`).
 */
const MONTHS = ['فروردین', 'اردیبهشت', 'خرداد', 'تیر', 'مرداد', 'شهریور', 'مهر', 'آبان', 'آذر', 'دی', 'بهمن', 'اسفند'];
const WEEK = ['ش', 'ی', 'د', 'س', 'چ', 'پ', 'ج'];
const nf = new Intl.NumberFormat('fa-IR', { useGrouping: false });
const fa = (n: number) => nf.format(n);
const pad = (n: number) => String(n).padStart(2, '0');
const iso = (jy: number, jm: number, jd: number) => { const g = toGregorian(jy, jm, jd); return `${g.gy}-${pad(g.gm)}-${pad(g.gd)}`; };
const parse = (s: string) => { const [y, m, d] = s.split('-').map(Number); return toJalaali(y, m, d); };
const show = (s: string) => { const j = parse(s); return `${fa(j.jy)}/${fa(j.jm).padStart(2, '۰')}/${fa(j.jd).padStart(2, '۰')}`; };
/** Today in Tehran, as a Gregorian string. */
const todayIso = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Tehran' }).format(new Date());

export function JalaliDateInput({ label, value, onChange, min, max, clearable = false, ariaLabel }: {
  label?: string; value: string; onChange: (gregorian: string) => void; min?: string; max?: string; clearable?: boolean; ariaLabel?: string;
}) {
  const [open, setOpen] = useState(false);
  const [years, setYears] = useState(false);
  const today = todayIso();
  const base = parse(value || today);
  const [view, setView] = useState<{ jy: number; jm: number }>({ jy: base.jy, jm: base.jm });
  const inRange = (s: string) => (!min || s >= min) && (!max || s <= max);
  const lo = parse(min ?? iso(base.jy - 6, 1, 1)).jy, hi = parse(max ?? iso(base.jy + 1, 12, 29)).jy;

  const go = (d: number) => setView((v) => { let m = v.jm + d, y = v.jy; if (m < 1) { m = 12; y--; } if (m > 12) { m = 1; y++; } return { jy: y, jm: m }; });
  const first = toGregorian(view.jy, view.jm, 1);
  const lead = (new Date(first.gy, first.gm - 1, first.gd).getDay() + 1) % 7;           // Saturday = 0
  const len = jalaaliMonthLength(view.jy, view.jm);
  const cells: (number | null)[] = [...Array(lead).fill(null), ...Array.from({ length: len }, (_, i) => i + 1)];
  const pick = (s: string) => { onChange(s); setOpen(false); setYears(false); };
  const canPrev = view.jy > lo || view.jm > 1, canNext = view.jy < hi || view.jm < 12;

  return (
    <div role="group" aria-label={ariaLabel ?? label ?? 'تاریخ'}>
      {label && <Text size="sm" fw={500} mb={4}>{label}</Text>}
      <Popover opened={open} onChange={setOpen} position="bottom" shadow="md" withinPortal zIndex={400} trapFocus returnFocus width={290}
        onOpen={() => { const b = parse(value || today); setView({ jy: b.jy, jm: b.jm }); setYears(false); }}>
        <Popover.Target>
          <Group gap={4} wrap="nowrap">
            <Button variant="default" size="sm" fullWidth justify="space-between" leftSection={<IconCalendar size={16} />} onClick={() => setOpen((o) => !o)} aria-haspopup="dialog" aria-expanded={open}
              aria-label={`${label ?? 'تاریخ'}: ${value ? show(value) : 'انتخاب نشده'}`} style={{ flex: 1, minWidth: 0 }}>
              <Text span size="sm" c={value ? undefined : 'dimmed'}>{value ? show(value) : 'انتخاب روز'}</Text>
            </Button>
            {clearable && value && <ActionIcon variant="subtle" color="gray" size="lg" aria-label="پاک کردن تاریخ" onClick={() => onChange('')}><IconX size={16} /></ActionIcon>}
          </Group>
        </Popover.Target>
        <Popover.Dropdown p="xs" role="dialog" aria-label="انتخاب تاریخ">
          <Group justify="space-between" mb={6} wrap="nowrap">
            <ActionIcon variant="subtle" color="gray" aria-label="ماه قبل" disabled={!canPrev || years} onClick={() => go(-1)}><IconChevronRight size={18} /></ActionIcon>
            <UnstyledButton onClick={() => setYears((y) => !y)} aria-label="انتخاب سال" aria-expanded={years} px={8} py={4} style={{ borderRadius: 8 }}>
              <Text fw={700}>{MONTHS[view.jm - 1]} {fa(view.jy)}</Text>
            </UnstyledButton>
            <ActionIcon variant="subtle" color="gray" aria-label="ماه بعد" disabled={!canNext || years} onClick={() => go(1)}><IconChevronLeft size={18} /></ActionIcon>
          </Group>
          {years ? (
            <SimpleGrid cols={3} spacing={4} style={{ maxHeight: 220, overflowY: 'auto' }}>
              {Array.from({ length: hi - lo + 1 }, (_, i) => hi - i).map((y) => (
                <Button key={y} size="compact-md" variant={y === view.jy ? 'filled' : 'subtle'} color={y === view.jy ? 'orange' : 'gray'} onClick={() => { setView({ jy: y, jm: view.jm }); setYears(false); }}>{fa(y)}</Button>
              ))}
            </SimpleGrid>
          ) : (
            <>
              <SimpleGrid cols={7} spacing={2} mb={2}>{WEEK.map((w) => <Text key={w} ta="center" size="xs" c="dimmed" fw={600}>{w}</Text>)}</SimpleGrid>
              <SimpleGrid cols={7} spacing={2}>
                {cells.map((d, i) => {
                  if (d === null) return <div key={`b${i}`} />;
                  const s = iso(view.jy, view.jm, d), sel = s === value, off = !inRange(s);
                  return (
                    <UnstyledButton key={s} disabled={off} onClick={() => pick(s)} aria-label={`${fa(d)} ${MONTHS[view.jm - 1]} ${fa(view.jy)}`} aria-pressed={sel}
                      style={{ height: 36, borderRadius: 8, display: 'grid', placeItems: 'center', fontWeight: sel || s === today ? 700 : 400, opacity: off ? 0.3 : 1,
                        background: sel ? 'var(--mantine-color-orange-6)' : undefined, color: sel ? '#fff' : undefined, border: s === today && !sel ? '1px solid var(--mantine-color-orange-6)' : '1px solid transparent' }}>
                      {fa(d)}
                    </UnstyledButton>
                  );
                })}
              </SimpleGrid>
            </>
          )}
          <Group justify="space-between" mt={8}>
            <Button size="compact-sm" variant="subtle" disabled={!inRange(today)} onClick={() => pick(today)}>امروز</Button>
            {clearable && <Button size="compact-sm" variant="subtle" color="gray" disabled={!value} onClick={() => { onChange(''); setOpen(false); }}>پاک کردن</Button>}
          </Group>
        </Popover.Dropdown>
      </Popover>
    </div>
  );
}
