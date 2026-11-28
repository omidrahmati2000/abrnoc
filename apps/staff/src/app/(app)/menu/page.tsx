'use client';
import { useState } from 'react';
import { ActionIcon, Badge, Button, Card, Divider, Group, MultiSelect, NumberInput, SegmentedControl, Select, Stack, Switch, Table, TagsInput, Text, Textarea, TextInput, Title } from '@mantine/core';
import { IconAdjustmentsHorizontal, IconEye, IconEyeOff, IconListDetails, IconPencil, IconPlus, IconQrcode, IconSearch, IconSoup, IconTrash } from '@tabler/icons-react';
import { QRCodeSVG } from 'qrcode.react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ALLERGEN_LABEL, TAG_LABEL, UNIT_LABEL, formatToman, type Allergen, type AttrDef, type ItemDetails, type ItemTag, type MenuItem } from '@narenj/contracts';
import { api } from '@/lib/api';
import { useSession } from '@/lib/session';
import { useMenu } from '@/lib/hooks';
import { useIsMobile } from '@/lib/responsive';
import { toastError, toastOk } from '@/lib/notify';
import { Sheet } from '@/components/Sheet';
import { CategoryManager } from '@/components/CategoryManager';
import { ImagePicker } from '@/components/ImagePicker';
import { OptionsEditor } from '@/components/OptionsEditor';
import { ItemEditor, type EditState } from '@/components/ItemEditor';

interface Ing { id: string; name: string; unit: 'g' | 'ml' | 'pcs' }
interface RecipeRow { ingredientId: string; qty: number | string; showToCustomer?: boolean }

export default function MenuAdminPage() {
  const { me, can, branchId, branchName } = useSession();
  const mobile = useIsMobile();
  const { data } = useMenu();
  const qc = useQueryClient();
  const [catsOpen, setCats] = useState(false);
  const manageRecipes = can('recipe.manage');
  const ings = useQuery({ queryKey: ['ingredients'], queryFn: () => api<Ing[]>('/ingredients'), enabled: manageRecipes });
  // recipes belong to inventory; the menu screen composes both views
  const recipes = useQuery({ queryKey: ['recipes-summary'], queryFn: () => api<{ menuItemId: string }[]>('/recipes/summary'), enabled: manageRecipes });
  const withRecipe = new Set(recipes.data?.map((r) => r.menuItemId));
  const [edit, setEdit] = useState<EditState | null>(null);
  const attrDefs = useQuery({ queryKey: ['attr-defs'], queryFn: () => api<AttrDef[]>('/menu/attributes') });
  const [saving, setSaving] = useState(false);
  const [recipe, setRecipe] = useState<{ item: MenuItem; rows: RecipeRow[] } | null>(null);
  const [qr, setQr] = useState(false);
  const [search, setSearch] = useState('');
  const [cat, setCat] = useState<string | null>(null);
  const [view, setView] = useState<'all' | 'norecipe' | 'off'>('all');
  const needle = search.trim().toLowerCase();
  const match = (i: MenuItem) => (!needle || i.name.toLowerCase().includes(needle)) && (view === 'all' || (view === 'norecipe' ? manageRecipes && !withRecipe.has(i.id) : !i.active || !i.available));
  const [optionsFor, setOptionsFor] = useState<MenuItem | null>(null);
  const refresh = () => { qc.invalidateQueries({ queryKey: ['menu'] }); qc.invalidateQueries({ queryKey: ['price-history'] }); };
  const origin = typeof window !== 'undefined' ? window.location.origin : '';
  const branch = me.branches.find((b) => b.id === branchId);

  async function saveItem() {
    if (!edit) return;
    const current = data?.items.find((x) => x.id === edit.itemId);
    setSaving(true);
    try {
      let id = edit.itemId;
      const base = { name: edit.name, description: edit.description, price: Number(edit.price), categoryId: edit.categoryId, prepMinutes: edit.prepMinutes === '' ? null : Number(edit.prepMinutes) };
      const clean = (d: ItemDetails): ItemDetails => Object.fromEntries(Object.entries(d).filter(([, v]) => v !== undefined && v !== '' && !(Array.isArray(v) && v.length === 0)));
      if (id) await api(`/menu/items/${id}`, { method: 'PATCH', body: { ...base, attributes: edit.attributes, ...(can('menu.branding') ? { imageId: edit.imageId, showDetails: edit.showDetails, details: clean(edit.details) } : {}) } });
      else {
        id = (await api<{ id: string }>('/menu/items', { body: base })).id;
        setEdit((e) => (e ? { ...e, itemId: id } : e));              // if a later step fails, "save" again updates THIS item instead of creating a second one
        await api(`/menu/items/${id}`, { method: 'PATCH', body: { attributes: edit.attributes, ...(edit.imageId || edit.showDetails ? { imageId: edit.imageId, showDetails: edit.showDetails, details: clean(edit.details) } : {}) } });
      }
      const bp = edit.branchPrice === '' ? null : Number(edit.branchPrice);
      if (can('menu.price') && bp !== (current?.branchPrice ?? null)) await api(`/menu/branch-items/${id}`, { method: 'PUT', body: { price: bp } });
      toastOk('ذخیره شد'); setEdit(null); refresh();
    } catch (e) { toastError(e); } finally { setSaving(false); }
  }
  async function openRecipe(item: MenuItem) {
    try { const r = await api<{ ingredientId: string; qty: number; showToCustomer: boolean }[]>(`/menu/items/${item.id}/recipe`); setRecipe({ item, rows: r }); } catch (e) { toastError(e); }
  }
  async function saveRecipe() {
    if (!recipe) return;
    try { await api(`/menu/items/${recipe.item.id}/recipe`, { method: 'PUT', body: { lines: recipe.rows.filter((r) => r.ingredientId && Number(r.qty) > 0).map((r) => ({ ingredientId: r.ingredientId, qty: Number(r.qty), showToCustomer: r.showToCustomer ?? true })) } }); toastOk('دستور پخت ذخیره شد'); setRecipe(null); qc.invalidateQueries({ queryKey: ['recipes-summary'] }); }
    catch (e) { toastError(e); }
  }
  async function toggle(i: MenuItem, patch: { active?: boolean; available?: boolean }) {
    try { if (patch.active !== undefined) await api(`/menu/items/${i.id}`, { method: 'PATCH', body: { active: patch.active } }); else await api(`/menu/branch-items/${i.id}`, { method: 'PUT', body: { available: patch.available } }); refresh(); }
    catch (e) { toastError(e); }
  }
  const unitOf = (id: string) => UNIT_LABEL[ings.data?.find((i) => i.id === id)?.unit ?? 'g'];
  const openEdit = (i: MenuItem) => setEdit({ itemId: i.id, name: i.name, description: i.description, price: i.basePrice, categoryId: i.categoryId, branchPrice: i.branchPrice ?? '', imageId: i.imageId, showDetails: i.showDetails, details: i.details ?? {}, prepMinutes: i.prepMinutes ?? '', attributes: i.attributes ?? {} });
  const rowActions = (i: MenuItem) => (
    <Group gap={6} wrap="nowrap">
      {manageRecipes && <ActionIcon size="lg" variant="light" aria-label="دستور پخت" onClick={() => openRecipe(i)}><IconSoup size={18} /></ActionIcon>}
      <ActionIcon size="lg" variant="light" color="grape" aria-label="اندازه و افزودنی" onClick={() => setOptionsFor(i)}><IconAdjustmentsHorizontal size={18} /></ActionIcon>
      <ActionIcon size="lg" variant="light" aria-label="ویرایش" onClick={() => openEdit(i)}><IconPencil size={18} /></ActionIcon>
    </Group>
  );
  const optBadge = (i: MenuItem) => (i.variants.length > 0 || i.addons.length > 0) && <Text size="xs" c="dimmed">{[i.variants.length > 0 && `${i.variants.length} اندازه`, i.addons.length > 0 && `${i.addons.length} افزودنی`].filter(Boolean).join('، ')}</Text>;
  const recipeBadge = (i: MenuItem) => manageRecipes && (!withRecipe.has(i.id) && <Badge color="orange" variant="light">بدون دستور پخت</Badge>);

  return (
    <Stack>
      <Group justify="space-between">
        <Title order={3}>منو و دستور پخت</Title>
        <Group gap="xs">
          <Button variant="default" leftSection={<IconListDetails size={18} />} onClick={() => setCats(true)}>دسته‌ها</Button>
          <Button variant="default" leftSection={<IconQrcode size={18} />} onClick={() => setQr(true)}>QR منو</Button>
          <Button leftSection={<IconPlus size={18} />} onClick={() => setEdit({ name: '', description: '', price: '', categoryId: data?.categories[0]?.id ?? null, branchPrice: '', imageId: null, showDetails: false, details: {}, prepMinutes: '', attributes: {} })}>آیتم جدید</Button>
        </Group>
      </Group>
      <Group gap="xs" wrap="wrap" align="flex-end">
        <TextInput flex={1} miw={200} aria-label="جستجوی آیتم" placeholder="جستجوی آیتم منو" leftSection={<IconSearch size={16} />} value={search} onChange={(e) => setSearch(e.currentTarget.value)} />
        <Select aria-label="فیلتر دسته" clearable placeholder="همهٔ دسته‌ها" comboboxProps={{ zIndex: 400 }} data={data?.categories.map((c) => ({ value: c.id, label: c.name })) ?? []} value={cat} onChange={setCat} />
        <SegmentedControl aria-label="نمایش" value={view} onChange={(v) => setView(v as typeof view)} data={[{ value: 'all', label: 'همه' }, ...(manageRecipes ? [{ value: 'norecipe', label: 'بدون دستور پخت' }] : []), { value: 'off', label: 'غیرفعال یا ناموجود' }]} />
      </Group>
      {data && data.items.filter(match).length === 0 && <Text c="dimmed" ta="center" py="lg">آیتمی با این فیلتر پیدا نشد</Text>}
      {data?.categories.filter((c) => !cat || c.id === cat).filter((c) => data.items.some((i) => i.categoryId === c.id && match(i))).map((c) => (
        <Card key={c.id} withBorder padding="sm">
          <Text fw={700} mb={6}>{c.name}</Text>
          {mobile ? (
            <Stack gap="sm">{data.items.filter((i) => i.categoryId === c.id && match(i)).map((i) => (
              <div key={i.id} style={{ opacity: i.active ? 1 : 0.55 }}>
                <Group justify="space-between" wrap="nowrap"><Group gap="xs" wrap="nowrap">{i.imageId && <img src={`/api/public/media/${i.imageId}`} alt="" width={40} height={40} style={{ borderRadius: 8, objectFit: 'cover' }} />}<Text fw={600}>{i.name}</Text></Group>{rowActions(i)}</Group>
                <Group gap={6} mt={2}><Text size="sm">{formatToman(i.price)}</Text>{i.branchPrice !== null && <Badge size="xs" variant="light">قیمت شعبه {branchName}</Badge>}{optBadge(i)}{recipeBadge(i)}</Group>
                <Group gap="lg" mt={6}><Switch size="md" label="در شعبه موجود" checked={i.available} onChange={(e) => toggle(i, { available: e.currentTarget.checked })} /><Switch size="md" label="فعال" checked={i.active} onChange={(e) => toggle(i, { active: e.currentTarget.checked })} /></Group>
              </div>))}</Stack>
          ) : (
            <Table verticalSpacing="xs"><Table.Tbody>{data.items.filter((i) => i.categoryId === c.id && match(i)).map((i) => (
              <Table.Tr key={i.id} style={{ opacity: i.active ? 1 : 0.5 }}>
                <Table.Td fw={600}><Group gap="xs" wrap="nowrap">{i.imageId && <img src={`/api/public/media/${i.imageId}`} alt="" width={36} height={36} style={{ borderRadius: 8, objectFit: 'cover' }} />}{i.name}{i.showDetails && <Badge size="xs" variant="light" color="grape">صفحهٔ جزئیات</Badge>}</Group></Table.Td>
                <Table.Td>{formatToman(i.price)}{i.branchPrice !== null && <Badge ml={6} size="xs" variant="light">قیمت شعبه {branchName}</Badge>}</Table.Td>
                <Table.Td><Group gap={4}>{optBadge(i)}{recipeBadge(i)}</Group></Table.Td>
                <Table.Td><Switch size="sm" label="در شعبه موجود" checked={i.available} onChange={(e) => toggle(i, { available: e.currentTarget.checked })} /></Table.Td>
                <Table.Td><Switch size="sm" label="فعال" checked={i.active} onChange={(e) => toggle(i, { active: e.currentTarget.checked })} /></Table.Td>
                <Table.Td><Group justify="flex-end">{rowActions(i)}</Group></Table.Td>
              </Table.Tr>))}</Table.Tbody></Table>
          )}
        </Card>
      ))}

      <ItemEditor state={edit} onChange={setEdit} onClose={() => setEdit(null)} onSave={saveItem} saving={saving} categories={data?.categories ?? []} attrDefs={attrDefs.data ?? []} canBranding={can('menu.branding')} canPrice={can('menu.price')} branchName={branchName} />

      <Sheet opened={!!recipe} onClose={() => setRecipe(null)} title={recipe && `دستور پخت — ${recipe.item.name}`} size="lg" full={mobile}>
        {recipe && <Stack>
          <Text size="sm" c="dimmed">مقدار مواد برای یک پرس. با ارسال سفارش به آشپزخانه، همین مقدار از موجودی شعبه کم می‌شود. تغییر دستور، مصرف‌های گذشته را عوض نمی‌کند.</Text>
          <Text size="xs" c="dimmed">دکمهٔ چشم (<IconEye size={12} style={{ verticalAlign: 'middle' }} />) تعیین می‌کند هر ماده در صفحهٔ غذا به مشتری نشان داده شود یا نه؛ فقط وقتی کار می‌کند که در ویرایش غذا «مواد از روی دستور پخت» را انتخاب کرده باشید.</Text>
          {recipe.rows.map((r, i) => (
            <Group key={i} wrap="nowrap" align="flex-end">
              <Select flex={1} size="md" searchable placeholder="ماده" comboboxProps={{ zIndex: 400 }} data={ings.data?.map((x) => ({ value: x.id, label: x.name })) ?? []} value={r.ingredientId || null} onChange={(v) => setRecipe({ ...recipe, rows: recipe.rows.map((x, k) => (k === i ? { ...x, ingredientId: v ?? '' } : x)) })} />
              <NumberInput w={118} size="md" inputMode="decimal" min={0} decimalScale={3} value={r.qty} onChange={(v) => setRecipe({ ...recipe, rows: recipe.rows.map((x, k) => (k === i ? { ...x, qty: v } : x)) })} rightSection={<Text size="xs" c="dimmed" pe={6}>{r.ingredientId ? unitOf(r.ingredientId) : ''}</Text>} rightSectionWidth={44} />
              <ActionIcon size="xl" variant={r.showToCustomer === false ? 'default' : 'light'} color={r.showToCustomer === false ? 'gray' : 'teal'} aria-pressed={r.showToCustomer !== false} aria-label={r.showToCustomer === false ? 'این ماده به مشتری نشان داده نمی‌شود؛ برای نمایش بزنید' : 'این ماده به مشتری نشان داده می‌شود؛ برای پنهان کردن بزنید'} title="نمایش به مشتری"
                onClick={() => setRecipe({ ...recipe, rows: recipe.rows.map((x, k) => (k === i ? { ...x, showToCustomer: x.showToCustomer === false } : x)) })}>{r.showToCustomer === false ? <IconEyeOff size={18} /> : <IconEye size={18} />}</ActionIcon>
              <ActionIcon size="xl" color="red" variant="subtle" aria-label="حذف" onClick={() => setRecipe({ ...recipe, rows: recipe.rows.filter((_, k) => k !== i) })}><IconTrash size={18} /></ActionIcon>
            </Group>
          ))}
          <Group justify="space-between">
            <Button size="md" variant="default" leftSection={<IconPlus size={16} />} onClick={() => setRecipe({ ...recipe, rows: [...recipe.rows, { ingredientId: '', qty: '' }] })}>ماده جدید</Button>
            <Button size="md" onClick={saveRecipe}>ذخیره</Button>
          </Group>
        </Stack>}
      </Sheet>

      <CategoryManager opened={catsOpen} onClose={() => setCats(false)} categories={data?.categories ?? []} counts={Object.fromEntries((data?.categories ?? []).map((c) => [c.id, (data?.items ?? []).filter((i) => i.categoryId === c.id).length]))} onChanged={() => qc.invalidateQueries({ queryKey: ['menu'] })} />

      <OptionsEditor item={optionsFor} onClose={() => setOptionsFor(null)} />

      <Sheet opened={qr} onClose={() => setQr(false)} title={`QR منوی شعبهٔ ${branchName}`} size="sm">
        <Stack align="center">
          {branch && <QRCodeSVG value={`${origin}/m/${branch.qr_token}`} size={220} marginSize={2} />}
          <Text size="xs" c="dimmed" ta="center" dir="ltr">{branch && `${origin}/m/${branch.qr_token}`}</Text>
          <Text size="sm" ta="center">این QR را روی میزها بگذارید. مشتری فقط منو و قیمت را می‌بیند؛ سفارش از طریق گارسون ثبت می‌شود.</Text>
        </Stack>
      </Sheet>
    </Stack>
  );
}
