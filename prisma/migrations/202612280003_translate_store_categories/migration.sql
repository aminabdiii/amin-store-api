-- Populate translations only when the original route and primary title are unchanged.
UPDATE "Category" AS category
SET "titleFa" = translation.fa
FROM (VALUES
    ('mobile', 'mobile', 'موبایل'),
    ('appliances', 'appliances', 'لوازم خانگی'),
    ('House-and-kitchen', 'house and kitchen', 'خانه و آشپزخانه'),
    ('digital-commodity', 'digital commodity', 'کالای دیجیتال'),
    ('clothes', 'clothes', 'پوشاک'),
    ('gold-and-silver', 'gold and silver', 'طلا و نقره'),
    ('cosmetics', 'cosmetics', 'آرایشی و بهداشتی'),
    ('medical-equipment', 'medical equipment', 'تجهیزات پزشکی'),
    ('sports-and-travel', 'sports and travel', 'ورزش و سفر'),
    ('car-and-motorcycle', 'car and motorcycle', 'خودرو و موتورسیکلت'),
    ('tools-and-equipment', 'tools and equipment', 'ابزار و تجهیزات'),
    ('gift-card', 'gift card', 'کارت هدیه'),
    ('edible-product', 'edible product', 'مواد غذایی'),
    ('toy-plaything', 'toy-plaything', 'اسباب‌بازی'),
    ('native-products', 'native products', 'محصولات بومی'),
    ('stationery', 'stationery', 'لوازم تحریر')
) AS translation(slug, title, fa)
WHERE category."titleFa" IS NULL
  AND category."slug" = translation.slug
  AND category."title" = translation.title;
