'use client';
import { useState, type ReactNode } from 'react';
import { Badge, Box, Button, Collapse, Divider, Drawer, Group, Modal, MultiSelect, NumberInput, ScrollArea, SegmentedControl, Select, Stack, Switch, TagsInput, Text, Textarea, TextInput, Title, UnstyledButton } from '@mantine/core';
import { IconChevronDown, IconPhoto } from '@tabler/icons-react';
import { ALLERGEN_LABEL, TAG_LABEL, formatToman, type Allergen, type AttrDef, type AttrValue, type ItemDetails, type ItemTag } from '@narenj/contracts';
import { useQuery } from '@tanstack/react-query';
import { api } from '@/lib/api';
import { useIsMobile } from '@/lib/responsive';
import { ImagePicker } from './ImagePicker';
import { PriceHistory } from './PriceHistory';

export interface EditState {
  itemId?: string; name: string; description: string; price: number | string; categoryId: string | null;
  branchPrice: number | string; imageId: string | null; showDetails: boolean; details: ItemDetails;
  prepMinutes: number | string; attributes: Record<string, AttrValue>;
}
interface Props {
  state: EditState | null; onChange: (s: EditState) => void; onClose: () => void; onSave: () => void; saving?: boolean;
  categories: { id: string; name: string }[]; attrDefs: AttrDef[]; canBranding: boolean; canPrice: boolean; branchName: string;
}

function Section({ title, hint, children }: { title: string; hint?: string; children: ReactNode }) {
  return (
    <Stack gap="sm">
      <div><Title order={5}>{title}</Title>{hint && <Text size="xs" c="dimmed">{hint}</Text>}</div>
      {children}
    </Stack>
  );
}

/** Live preview of what a guest sees for this item: the editor's reward for filling the form in. */
function GuestPreview({ s, price }: { s: EditState; price: number }) {
  const d = s.details;
  return (
    <Box style={{ borderRadius: 16, overflow: 'hidden', border: '1px solid var(--mantine-color-default-border)', background: 'var(--mantine-color-body)' }}>
      <Box style={{ position: 'relative', aspectRatio: '4 / 3', overflow: 'hidden', background: 'var(--mantine-color-gray-light)', display: 'grid', placeItems: 'center' }}>
        {s.imageId ? <img src={`/api/public/media/${s.imageId}`} alt="" style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', objectFit: 'cover' }} /> : <IconPhoto size={36} color="var(--mantine-color-dimmed)" />}
      </Box>
      <Stack gap={6} p="md">
        <Group justify="space-between" align="flex-start" wrap="nowrap" gap="xs">
          <Text fw={800} size="lg" lh={1.3}>{s.name.trim() || 'نام آیتم'}</Text>
          <Text fw={700} c="orange.8" style={{ whiteSpace: 'nowrap' }}>{price > 0 ? formatToman(price) : '؟'}</Text>
        </Group>
        {s.description.trim() && <Text size="sm" c="dimmed">{s.description}</Text>}
        {s.showDetails && (
          <Group gap={6} mt={4}>
            {(d.tags ?? []).map((t) => <Badge key={t} variant="light" color="teal">{TAG_LABEL[t]}</Badge>)}
            {(d.allergens ?? []).map((a) => <Badge key={a} variant="light" color="red">{ALLERGEN_LABEL[a]}</Badge>)}
            {d.calories !== undefined && <Badge variant="light" color="gray">{d.calories} کالری</Badge>}
            {s.prepMinutes !== '' && <Badge variant="light" color="gray">{s.prepMinutes} دقیقه</Badge>}
          </Group>
        )}
      </Stack>
    </Box>
  );
}

export function ItemEditor({ state: s, onChange, onClose, onSave, saving, categories, attrDefs, canBranding, canPrice, branchName }: Props) {
  const mobile = useIsMobile();
  const [more, setMore] = useState(false);
  const [hist, setHist] = useState(false);
  // in "from the recipe" mode the owner sees which recipe lines the guest will be shown (only people who may read recipes get the list)
  const recipeMode = s?.details.ingredientsMode === 'recipe';
  const recipe = useQuery({ queryKey: ['recipe', s?.itemId], enabled: !!s?.itemId && recipeMode, retry: false, queryFn: () => api<{ ingredientId: string; name: string; showToCustomer: boolean }[]>(`/menu/items/${s!.itemId}/recipe`) });
  if (!s) return null;
  const set = (patch: Partial<EditState>) => onChange({ ...s, ...patch });
  const setD = (patch: Partial<ItemDetails>) => onChange({ ...s, details: { ...s.details, ...patch } });
  const effective = Number(s.branchPrice === '' ? s.price : s.branchPrice) || 0;
  const valid = s.name.trim().length > 0 && s.price !== '' && !!s.categoryId;
  const title = s.itemId ? `ویرایش «${s.name || 'آیتم'}»` : 'آیتم جدید';

  const form = (
    <Stack gap="xl">
      <Section title="اطلاعات اصلی">
        <TextInput size="md" label="نام" value={s.name} onChange={(e) => set({ name: e.currentTarget.value })} maxLength={80} data-autofocus={mobile ? undefined : true} />
        <TextInput size="md" label="توضیح کوتاه" description="زیر نام آیتم در منوی مشتری دیده می‌شود" value={s.description} onChange={(e) => set({ description: e.currentTarget.value })} maxLength={300} />
        <Select size="md" label="دسته" allowDeselect={false} comboboxProps={{ zIndex: 400 }} data={categories.map((c) => ({ value: c.id, label: c.name }))} value={s.categoryId} onChange={(v) => set({ categoryId: v })} />
      </Section>

      <Section title="قیمت" hint="تغییر قیمت فقط روی سفارش‌های بعدی اثر دارد؛ صورتحساب‌های قبلی همان قیمت زمان ثبت را نگه می‌دارند.">
        <Group grow align="flex-start">
          <NumberInput size="md" inputMode="numeric" label="قیمت پایه" suffix=" تومان" value={s.price} onChange={(v) => set({ price: v })} min={0} thousandSeparator="٬" />
          {s.itemId && canPrice && <NumberInput size="md" inputMode="numeric" label={`قیمت شعبهٔ ${branchName}`} description="خالی = همان قیمت پایه" suffix=" تومان" value={s.branchPrice} onChange={(v) => set({ branchPrice: v })} min={0} thousandSeparator="٬" />}
        </Group>
        {s.itemId && (
          <>
            <Button variant="subtle" size="compact-md" w="fit-content" leftSection={<IconChevronDown size={16} style={{ transform: hist ? 'rotate(180deg)' : undefined }} />} aria-expanded={hist} onClick={() => setHist((v) => !v)}>تاریخچهٔ قیمت</Button>
            <PriceHistory itemId={s.itemId} open={hist} />
          </>
        )}
      </Section>

      <Section title="آماده‌سازی" hint="زمان تقریبی تا آماده‌شدن. آشپزخانه و صندوق «حدود چند دقیقه» را می‌بینند و مشتری هم در صفحهٔ جزئیات. بعداً می‌تواند بر پایهٔ شلوغی و تاریخچه تخمین بهتری بدهد؛ زمان واقعی هر قلم از همین حالا ثبت می‌شود.">
        <NumberInput size="md" inputMode="numeric" label="آماده‌سازی (دقیقه)" description="خالی = نامشخص" suffix=" دقیقه" min={0} max={240} value={s.prepMinutes} onChange={(v) => set({ prepMinutes: v })} />
      </Section>

      {attrDefs.some((d) => d.active) && (
        <Section title="ویژگی‌های اختصاصی" hint="هر مجموعه ویژگی‌های خودش را تعریف می‌کند (کالری، برچسب، تندی، حلال…). از «ویژگی‌ها» در منو اضافه یا ویرایش کنید.">
          {attrDefs.filter((d) => d.active).map((d) => <AttrField key={d.key} def={d} value={s.attributes[d.key]} onChange={(v) => { const next = { ...s.attributes }; if (v === undefined || v === '' || (Array.isArray(v) && !v.length)) delete next[d.key]; else next[d.key] = v; set({ attributes: next }); }} />)}
        </Section>
      )}

      {canBranding && (
        <Section title="نمایش برای مشتری">
          <ImagePicker kind="item" label="عکس غذا" value={s.imageId} onChange={(id) => set({ imageId: id })} />
          <UnstyledButton onClick={() => { const next = !s.showDetails; set({ showDetails: next }); setMore(next); }} aria-pressed={s.showDetails} p="sm"
            style={{ border: '1px solid var(--mantine-color-default-border)', borderRadius: 12, background: s.showDetails ? 'var(--mantine-color-orange-light)' : undefined }}>
            <Group justify="space-between" wrap="nowrap">
              <div><Text fw={600} size="sm">صفحهٔ جزئیات برای این آیتم</Text><Text size="xs" c="dimmed">مشتری با لمس آیتم، مواد، آلرژن و کالری را می‌بیند.</Text></div>
              <Switch tabIndex={-1} aria-hidden checked={s.showDetails} onChange={() => undefined} style={{ pointerEvents: 'none' }} />
            </Group>
          </UnstyledButton>
          <Collapse expanded={s.showDetails && more} transitionDuration={150}>
            <Stack gap="sm">
              <Textarea size="md" label="توضیح کامل" autosize minRows={3} maxLength={1200} value={s.details.long ?? ''} onChange={(e) => setD({ long: e.currentTarget.value })} />
              <div>
                <Text size="sm" fw={500} mb={4}>مواد تشکیل‌دهنده برای مشتری</Text>
                <SegmentedControl fullWidth size="sm" aria-label="روش نمایش مواد" value={s.details.ingredientsMode ?? 'manual'} onChange={(v) => setD({ ingredientsMode: v as 'manual' | 'recipe' })}
                  data={[{ value: 'manual', label: 'فهرست دلخواه' }, { value: 'recipe', label: 'از روی دستور پخت' }]} />
                {recipeMode ? (
                  <Stack gap={6} mt="xs">
                    <Text size="xs" c="dimmed">مشتری همان موادی را می‌بیند که در «دستور پخت» این غذا گذاشته‌اید. برای پنهان کردن یک ماده (مثلاً روغن یا نمک)، در دستور پخت دکمهٔ چشم کنار آن را ببندید.</Text>
                    {!s.itemId && <Text size="xs" c="dimmed">ابتدا غذا را ذخیره کنید و دستور پخت را بنویسید.</Text>}
                    {recipe.data && (
                      <Group gap={6}>
                        {recipe.data.length === 0 && <Text size="xs" c="orange.8">این غذا هنوز دستور پخت ندارد؛ مشتری موادی نمی‌بیند.</Text>}
                        {recipe.data.map((r) => <Badge key={r.ingredientId} variant={r.showToCustomer ? 'light' : 'outline'} color={r.showToCustomer ? 'teal' : 'gray'} style={r.showToCustomer ? undefined : { textDecoration: 'line-through' }}>{r.name}</Badge>)}
                      </Group>)}
                  </Stack>
                ) : <TagsInput size="md" mt="xs" aria-label="فهرست مواد" description="بعد از هر مورد Enter بزنید" value={s.details.ingredients ?? []} onChange={(v) => setD({ ingredients: v })} maxTags={20} comboboxProps={{ zIndex: 400 }} />}
              </div>
              <MultiSelect size="md" label="آلرژن‌ها" placeholder="انتخاب" data={(Object.keys(ALLERGEN_LABEL) as Allergen[]).map((a) => ({ value: a, label: ALLERGEN_LABEL[a] }))} value={s.details.allergens ?? []} onChange={(v) => setD({ allergens: v as Allergen[] })} comboboxProps={{ zIndex: 400 }} />
              <MultiSelect size="md" label="برچسب‌ها" placeholder="انتخاب" data={(Object.keys(TAG_LABEL) as ItemTag[]).map((t) => ({ value: t, label: TAG_LABEL[t] }))} value={s.details.tags ?? []} onChange={(v) => setD({ tags: v as ItemTag[] })} comboboxProps={{ zIndex: 400 }} />
              <Group grow align="flex-start">
                <NumberInput size="md" inputMode="numeric" label="کالری" min={0} max={5000} value={s.details.calories ?? ''} onChange={(v) => setD({ calories: v === '' ? undefined : Number(v) })} />
              </Group>
              <TextInput size="md" label="اندازهٔ سرو" placeholder="مثلاً یک نفر" maxLength={40} value={s.details.portion ?? ''} onChange={(e) => setD({ portion: e.currentTarget.value })} />
            </Stack>
          </Collapse>
          {s.showDetails && !more && <Button variant="subtle" size="compact-md" leftSection={<IconChevronDown size={16} />} onClick={() => setMore(true)} w="fit-content">ویرایش جزئیات</Button>}
        </Section>
      )}
    </Stack>
  );

  const footer = (
    <Group justify="space-between" p="md" style={{ borderTop: '1px solid var(--mantine-color-default-border)', background: 'var(--mantine-color-body)' }}>
      <Button variant="subtle" color="gray" size="md" onClick={onClose}>انصراف</Button>
      <Button size="md" onClick={onSave} loading={saving} disabled={!valid} miw={140}>ذخیرهٔ آیتم</Button>
    </Group>
  );

  if (mobile) {
    return (
      <Drawer opened onClose={onClose} title={title} position="bottom" size="100%" padding={0} zIndex={300} lockScroll
        styles={{ content: { display: 'flex', flexDirection: 'column' }, body: { flex: 1, display: 'flex', flexDirection: 'column', minHeight: 0, paddingBottom: 'env(safe-area-inset-bottom)' }, title: { fontWeight: 700 } }}>
        <ScrollArea style={{ flex: 1 }} p="md"><Stack gap="xl"><Box><Text size="xs" c="dimmed" mb={6}>پیش‌نمایش برای مشتری</Text><GuestPreview s={s} price={effective} /></Box>{form}</Stack></ScrollArea>
        {footer}
      </Drawer>
    );
  }
  return (
    <Modal opened onClose={onClose} title={title} size="min(980px, 94vw)" centered zIndex={300} padding={0} radius="lg"
      styles={{ header: { padding: '16px 24px', borderBottom: '1px solid var(--mantine-color-default-border)' }, title: { fontWeight: 800, fontSize: 18 } }}>
      <Box style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1.5fr) minmax(280px, 1fr)', minHeight: 0 }}>
        <ScrollArea.Autosize mah="calc(90dvh - 150px)" p="xl">{form}</ScrollArea.Autosize>
        <Box p="xl" bg="light-dark(var(--mantine-color-gray-0), var(--mantine-color-dark-8))" style={{ borderInlineStart: '1px solid var(--mantine-color-default-border)' }}>
          <Box style={{ position: 'sticky', top: 0 }}>
            <Text size="sm" fw={600} mb="xs">پیش‌نمایش در منوی مشتری</Text>
            <GuestPreview s={s} price={effective} />
            <Divider my="md" />
            <Text size="xs" c="dimmed">با هر تغییر در فرم، این کارت همان‌جا به‌روز می‌شود.</Text>
          </Box>
        </Box>
      </Box>
      {footer}
    </Modal>
  );
}

/** One field of a restaurant-defined attribute, drawn from its definition (the type decides the control). */
function AttrField({ def, value, onChange }: { def: AttrDef; value: AttrValue | undefined; onChange: (v: AttrValue | undefined) => void }) {
  const label = def.unit ? `${def.label} (${def.unit})` : def.label;
  const data = def.options.map((o) => ({ value: o.value, label: o.label }));
  if (def.type === 'text') return <TextInput size="md" label={label} maxLength={200} value={(value as string) ?? ''} onChange={(e) => onChange(e.currentTarget.value)} />;
  if (def.type === 'number') return <NumberInput size="md" inputMode="decimal" label={label} value={(value as number) ?? ''} onChange={(v) => onChange(v === '' ? undefined : Number(v))} />;
  if (def.type === 'boolean') return <Switch size="md" label={label} checked={value === true} onChange={(e) => onChange(e.currentTarget.checked ? true : undefined)} />;
  if (def.type === 'select') return <Select size="md" label={label} clearable data={data} comboboxProps={{ zIndex: 400 }} value={(value as string) ?? null} onChange={(v) => onChange(v ?? undefined)} />;
  return <MultiSelect size="md" label={label} data={data} comboboxProps={{ zIndex: 400 }} value={(value as string[]) ?? []} onChange={(v) => onChange(v)} />;
}
