'use client';
import { useEffect, useState } from 'react';
import { ActionIcon, Alert, Badge, Button, Card, Divider, Group, NumberInput, Radio, Select, Stack, Text, TextInput } from '@mantine/core';
import { IconPlus, IconSoup, IconTrash } from '@tabler/icons-react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { UNIT_LABEL, formatToman, type Addon, type MenuItem, type Variant } from '@narenj/contracts';
import { api } from '@/lib/api';
import { useSession } from '@/lib/session';
import { toastError, toastOk } from '@/lib/notify';
import { Sheet } from '@/components/Sheet';

type VRow = { id?: string; name: string; priceDelta: number | string; recipeFactor: number | string; isDefault: boolean };
type ARow = { id?: string; name: string; price: number | string; maxQty: number | string };
interface Ing { id: string; name: string; unit: 'g' | 'ml' | 'pcs' }

/** Owner-defined sizes (price delta + stock factor) and add-ons (price + optional own stock recipe) for one item. Fully optional. */
export function OptionsEditor({ item, onClose }: { item: MenuItem | null; onClose: () => void }) {
  const { can } = useSession();
  const qc = useQueryClient();
  const [v, setV] = useState<VRow[]>([]); const [a, setA] = useState<ARow[]>([]);
  const [busy, setBusy] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [recipe, setRecipe] = useState<{ addon: ARow; rows: { ingredientId: string; qty: number | string }[] } | null>(null);
  const [adj, setAdj] = useState<{ variant: VRow; rows: { ingredientId: string; qty: number | string }[] } | null>(null);
  const ings = useQuery({ queryKey: ['ingredients'], queryFn: () => api<Ing[]>('/ingredients'), enabled: !!item && can('recipe.manage') });

  const load = async (id: string) => {
    setLoaded(false);
    const r = await api<{ variants: Variant[]; addons: Addon[] }>(`/menu/items/${id}/options`);
    setV(r.variants.map((x) => ({ id: x.id, name: x.name, priceDelta: x.priceDelta, recipeFactor: x.recipeFactor, isDefault: x.isDefault })));
    setA(r.addons.map((x) => ({ id: x.id, name: x.name, price: x.price, maxQty: x.maxQty })));
    setLoaded(true);
  };
  useEffect(() => { if (item) { setV([]); setA([]); load(item.id).catch(toastError); } }, [item?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  async function save() {
    if (!item || !loaded) return;
    setBusy(true);
    try {
      await api(`/menu/items/${item.id}/options`, { method: 'PUT', body: {
        variants: v.map((x) => ({ id: x.id, name: x.name, priceDelta: Number(x.priceDelta) || 0, recipeFactor: Number(x.recipeFactor) || 1, isDefault: x.isDefault })),
        addons: a.map((x) => ({ id: x.id, name: x.name, price: Number(x.price) || 0, maxQty: Number(x.maxQty) || 1 })) } });
      toastOk('گزینه‌ها ذخیره شد'); await load(item.id); qc.invalidateQueries({ queryKey: ['menu'] });
    } catch (e) { toastError(e); } finally { setBusy(false); }
  }
  async function openRecipe(row: ARow) {
    try { const r = await api<{ ingredientId: string; qty: number }[]>(`/menu/addons/${row.id}/recipe`); setRecipe({ addon: row, rows: r }); } catch (e) { toastError(e); }
  }
  async function saveRecipe() {
    if (!recipe?.addon.id) return;
    try { await api(`/menu/addons/${recipe.addon.id}/recipe`, { method: 'PUT', body: { lines: recipe.rows.filter((r) => r.ingredientId && Number(r.qty) > 0).map((r) => ({ ingredientId: r.ingredientId, qty: Number(r.qty) })) } }); toastOk('دستور مصرف افزودنی ذخیره شد'); setRecipe(null); qc.invalidateQueries({ queryKey: ['recipes-summary'] }); }
    catch (e) { toastError(e); }
  }
  async function openAdj(row: VRow) {
    try { const r = await api<{ ingredientId: string; qty: number }[]>(`/menu/variants/${row.id}/recipe`); setAdj({ variant: row, rows: r }); } catch (e) { toastError(e); }
  }
  async function saveAdj() {
    if (!adj?.variant.id) return;
    try { await api(`/menu/variants/${adj.variant.id}/recipe`, { method: 'PUT', body: { lines: adj.rows.filter((r) => r.ingredientId && Number(r.qty) !== 0 && r.qty !== '').map((r) => ({ ingredientId: r.ingredientId, qty: Number(r.qty) })) } }); toastOk('مصرف این اندازه ذخیره شد'); setAdj(null); }
    catch (e) { toastError(e); }
  }
  const unitOf = (id: string) => UNIT_LABEL[ings.data?.find((i) => i.id === id)?.unit ?? 'g'];
  const base = item?.price ?? 0;

  return (
    <>
      <Sheet opened={!!item} onClose={onClose} title={item && `اندازه و افزودنی — ${item.name}`} size="lg" full>
        {item && (
          <Stack>
            <Alert variant="light" color="orange" py="xs"><Text size="sm">همه‌چیز اختیاری است. آیتمی که اندازه ندارد مثل قبل یک‌ضربه اضافه می‌شود. قیمت پایهٔ این آیتم: <b>{formatToman(base)}</b></Text></Alert>

            <Divider label="اندازه‌ها" labelPosition="center" />
            <Text size="xs" c="dimmed">مثلاً کوچک / متوسط / بزرگ. «تفاوت قیمت» نسبت به قیمت پایه است (منفی هم مجاز). هر اندازه می‌تواند فقط از بعضی مواد بیشتر (یا کمتر) مصرف کند: با «مواد متفاوت این اندازه» مقدار اضافه یا کمِ همان مواد را بنویسید. «ضریب کلی» فقط وقتی است که همهٔ مواد واقعاً به یک نسبت زیاد می‌شوند (مثلاً پارچ = ۳ لیوان).</Text>
            {v.map((r, i) => (
              <Card key={i} withBorder padding="xs"><Stack gap="xs">
                <Group wrap="nowrap" align="flex-end">
                  <TextInput flex={1} size="md" label="نام" placeholder="مثلاً بزرگ" maxLength={30} value={r.name} onChange={(e) => setV(v.map((x, k) => (k === i ? { ...x, name: e.currentTarget.value } : x)))} />
                  <ActionIcon size="xl" color="red" variant="subtle" aria-label="حذف اندازه" onClick={() => setV(v.filter((_, k) => k !== i))}><IconTrash size={18} /></ActionIcon>
                </Group>
                <Group grow align="flex-end">
                  <NumberInput size="md" inputMode="numeric" label="تفاوت قیمت (تومان)" thousandSeparator="٬" styles={{ input: { direction: 'ltr', textAlign: 'right' } }} value={r.priceDelta} onChange={(x) => setV(v.map((y, k) => (k === i ? { ...y, priceDelta: x } : y)))} description={`قیمت نهایی: ${formatToman(Math.max(0, base + (Number(r.priceDelta) || 0)))}`} />
                  <NumberInput size="md" inputMode="decimal" label="ضریب کلی (اختیاری)" description="۱ = بدون تغییر" min={0.1} max={20} step={0.1} decimalScale={2} value={r.recipeFactor} onChange={(x) => setV(v.map((y, k) => (k === i ? { ...y, recipeFactor: x } : y)))} />
                </Group>
                {can('recipe.manage') && (r.id
                  ? <Button variant="light" leftSection={<IconSoup size={16} />} onClick={() => openAdj(r)}>مواد متفاوت این اندازه (اختیاری)</Button>
                  : <Badge variant="light" color="gray" w="fit-content">برای تعریف مصرف این اندازه، ابتدا ذخیره کنید</Badge>)}
                <Radio size="md" label="اندازهٔ پیش‌فرض" checked={r.isDefault} onChange={() => setV(v.map((y, k) => ({ ...y, isDefault: k === i })))} />
              </Stack></Card>
            ))}
            <Button variant="default" leftSection={<IconPlus size={16} />} onClick={() => setV([...v, { name: '', priceDelta: 0, recipeFactor: 1, isDefault: v.length === 0 }])}>افزودن اندازه</Button>

            <Divider label="افزودنی‌ها" labelPosition="center" />
            <Text size="xs" c="dimmed">مثلاً سس مخصوص، پنیر اضافه، شات اضافه. هر افزودنی قیمت خودش را دارد و می‌تواند (اختیاری) مصرف انبار مخصوص خودش را داشته باشد.</Text>
            {a.map((r, i) => (
              <Card key={i} withBorder padding="xs"><Stack gap="xs">
                <Group wrap="nowrap" align="flex-end">
                  <TextInput flex={1} size="md" label="نام" placeholder="مثلاً سس مخصوص" maxLength={40} value={r.name} onChange={(e) => setA(a.map((x, k) => (k === i ? { ...x, name: e.currentTarget.value } : x)))} />
                  <ActionIcon size="xl" color="red" variant="subtle" aria-label="حذف افزودنی" onClick={() => setA(a.filter((_, k) => k !== i))}><IconTrash size={18} /></ActionIcon>
                </Group>
                <Group grow align="flex-end">
                  <NumberInput size="md" inputMode="numeric" label="قیمت (تومان)" min={0} thousandSeparator="٬" value={r.price} onChange={(x) => setA(a.map((y, k) => (k === i ? { ...y, price: x } : y)))} />
                  <NumberInput size="md" inputMode="numeric" label="حداکثر تعداد" min={1} max={10} value={r.maxQty} onChange={(x) => setA(a.map((y, k) => (k === i ? { ...y, maxQty: x } : y)))} />
                </Group>
                {can('recipe.manage') && (r.id
                  ? <Button variant="light" leftSection={<IconSoup size={16} />} onClick={() => openRecipe(r)}>مصرف انبار این افزودنی (اختیاری)</Button>
                  : <Badge variant="light" color="gray" w="fit-content">برای تعریف مصرف انبار، ابتدا ذخیره کنید</Badge>)}
              </Stack></Card>
            ))}
            <Button variant="default" leftSection={<IconPlus size={16} />} onClick={() => setA([...a, { name: '', price: 0, maxQty: 1 }])}>افزودن افزودنی</Button>
            <Button size="lg" onClick={save} loading={busy} disabled={!loaded || v.some((x) => !x.name.trim()) || a.some((x) => !x.name.trim())}>ذخیرهٔ گزینه‌ها</Button>
          </Stack>
        )}
      </Sheet>

      <Sheet opened={!!recipe} onClose={() => setRecipe(null)} title={recipe && `مصرف انبار — ${recipe.addon.name}`} size="lg" full>
        {recipe && (
          <Stack>
            <Text size="sm" c="dimmed">به ازای یک عدد از این افزودنی، چه مقدار از کدام ماده کم شود. اگر چیزی ثبت نکنید، فقط قیمت حساب می‌شود و انبار تغییر نمی‌کند.</Text>
            {recipe.rows.map((r, i) => (
              <Group key={i} wrap="nowrap" align="flex-end">
                <Select flex={1} size="md" searchable aria-label="ماده" placeholder="ماده" comboboxProps={{ zIndex: 400 }} data={ings.data?.map((x) => ({ value: x.id, label: x.name })) ?? []} value={r.ingredientId || null} onChange={(val) => setRecipe({ ...recipe, rows: recipe.rows.map((x, k) => (k === i ? { ...x, ingredientId: val ?? '' } : x)) })} />
                <NumberInput w={120} size="md" aria-label="مقدار" inputMode="decimal" min={0} decimalScale={3} value={r.qty} onChange={(x) => setRecipe({ ...recipe, rows: recipe.rows.map((y, k) => (k === i ? { ...y, qty: x } : y)) })} rightSection={<Text size="xs" c="dimmed" pe={6}>{r.ingredientId ? unitOf(r.ingredientId) : ''}</Text>} rightSectionWidth={44} />
                <ActionIcon size="xl" color="red" variant="subtle" aria-label="حذف" onClick={() => setRecipe({ ...recipe, rows: recipe.rows.filter((_, k) => k !== i) })}><IconTrash size={18} /></ActionIcon>
              </Group>
            ))}
            <Group justify="space-between"><Button variant="default" leftSection={<IconPlus size={16} />} onClick={() => setRecipe({ ...recipe, rows: [...recipe.rows, { ingredientId: '', qty: '' }] })}>ماده جدید</Button><Button onClick={saveRecipe}>ذخیره</Button></Group>
          </Stack>
        )}
      </Sheet>

      <Sheet opened={!!adj} onClose={() => setAdj(null)} title={adj && `مواد متفاوت اندازهٔ «${adj.variant.name}»`} size="lg" full>
        {adj && (
          <Stack>
            <Text size="sm" c="dimmed">فقط موادی را بنویسید که این اندازه نسبت به دستور پخت پایه <b>بیشتر</b> یا <b>کمتر</b> مصرف می‌کند. عدد مثبت = بیشتر (مثلاً ۱۲۰ میلی‌لیتر شیر اضافه)، عدد منفی = کمتر. موادی که اینجا نیستند، همان مقدار پایه (ضربدر ضریب کلی) کم می‌شوند.</Text>
            {adj.rows.map((r, i) => (
              <Group key={i} wrap="nowrap" align="flex-end">
                <Select flex={1} size="md" searchable aria-label="ماده" placeholder="ماده" comboboxProps={{ zIndex: 400 }} data={ings.data?.map((x) => ({ value: x.id, label: x.name })) ?? []} value={r.ingredientId || null} onChange={(val) => setAdj({ ...adj, rows: adj.rows.map((x, k) => (k === i ? { ...x, ingredientId: val ?? '' } : x)) })} />
                <NumberInput w={140} size="md" aria-label="مقدار اضافه یا کم (عدد منفی = کمتر)" inputMode="decimal" allowNegative decimalScale={3} placeholder="+۱۲۰ یا -۴۰" value={r.qty} onChange={(x) => setAdj({ ...adj, rows: adj.rows.map((y, k) => (k === i ? { ...y, qty: x } : y)) })} styles={{ input: { direction: 'ltr', textAlign: 'right' } }} rightSection={<Text size="xs" c="dimmed" pe={6}>{r.ingredientId ? unitOf(r.ingredientId) : ''}</Text>} rightSectionWidth={44} />
                <ActionIcon size="xl" color="red" variant="subtle" aria-label="حذف" onClick={() => setAdj({ ...adj, rows: adj.rows.filter((_, k) => k !== i) })}><IconTrash size={18} /></ActionIcon>
              </Group>
            ))}
            <Group justify="space-between"><Button variant="default" leftSection={<IconPlus size={16} />} onClick={() => setAdj({ ...adj, rows: [...adj.rows, { ingredientId: '', qty: '' }] })}>ماده جدید</Button><Button onClick={saveAdj}>ذخیره</Button></Group>
          </Stack>
        )}
      </Sheet>
    </>
  );
}
