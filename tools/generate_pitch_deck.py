import os
import pptx
from pptx.util import Inches, Pt
from pptx.enum.text import PP_ALIGN
from pptx.dml.color import RGBColor
from pptx.enum.shapes import MSO_SHAPE

def create_pitch_deck():
    prs = pptx.Presentation()
    prs.slide_width = Inches(13.333)
    prs.slide_height = Inches(7.5)
    blank_layout = prs.slide_layouts[6]

    DARK_BG = RGBColor(15, 23, 42)       # #0f172a
    CARD_BG = RGBColor(30, 41, 59)       # #1e293b
    CARD_BORDER = RGBColor(51, 65, 85)   # #334155
    CYAN_ACCENT = RGBColor(6, 182, 212)  # #06b6d4
    BRAND_BLUE = RGBColor(59, 130, 246)  # #3b82f6
    TEXT_WHITE = RGBColor(255, 255, 255)
    TEXT_GRAY = RGBColor(148, 163, 184)  # #94a3b8
    GREEN_ACCENT = RGBColor(16, 185, 129)# #10b981
    ORANGE_ACCENT = RGBColor(245, 158, 11) # #f59e0b
    RED_ACCENT = RGBColor(239, 68, 68)

    def set_bg(slide):
        bg = slide.shapes.add_shape(MSO_SHAPE.RECTANGLE, 0, 0, Inches(13.333), Inches(7.5))
        bg.fill.solid()
        bg.fill.fore_color.rgb = DARK_BG
        bg.line.color.rgb = DARK_BG
        return bg

    def add_header(slide, title, category="E-CODE ERP | YOSHLAR VENTURES ARIZASI"):
        header_box = slide.shapes.add_textbox(Inches(0.8), Inches(0.4), Inches(11.7), Inches(1.1))
        tf = header_box.text_frame
        tf.word_wrap = True
        tf.margin_top = tf.margin_left = tf.margin_right = tf.margin_bottom = 0
        p1 = tf.paragraphs[0]
        p1.text = category.upper()
        p1.font.size = Pt(11)
        p1.font.bold = True
        p1.font.color.rgb = CYAN_ACCENT
        
        p2 = tf.add_paragraph()
        p2.text = title
        p2.font.size = Pt(23)
        p2.font.bold = True
        p2.font.color.rgb = TEXT_WHITE
        p2.space_before = Pt(4)

    def add_card(slide, left, top, width, height, bg_color=CARD_BG, border_color=CARD_BORDER):
        card = slide.shapes.add_shape(MSO_SHAPE.ROUNDED_RECTANGLE, Inches(left), Inches(top), Inches(width), Inches(height))
        card.fill.solid()
        card.fill.fore_color.rgb = bg_color
        card.line.color.rgb = border_color
        card.line.width = Pt(1)
        return card

    # =========================================================================
    # SLIDE 1: Muqova (Title Slide)
    # =========================================================================
    s1 = prs.slides.add_slide(blank_layout)
    set_bg(s1)

    logo_path = "frontend/public/ecode-logo.png"
    if os.path.exists(logo_path):
        s1.shapes.add_picture(logo_path, Inches(0.8), Inches(1.0), height=Inches(0.9))

    title_box = s1.shapes.add_textbox(Inches(0.8), Inches(2.3), Inches(11.7), Inches(3.2))
    tf1 = title_box.text_frame
    tf1.word_wrap = True
    
    p = tf1.paragraphs[0]
    p.text = "E-CODE ERP & POS TIZIMI"
    p.font.size = Pt(36)
    p.font.bold = True
    p.font.color.rgb = TEXT_WHITE

    p2 = tf1.add_paragraph()
    p2.text = "Kichik va o'rta biznesni (savdo, distribyutsiya, ishlab chiqarish) to'liq avtomatlashtiruvchi bulutli ekotizim"
    p2.font.size = Pt(18)
    p2.font.color.rgb = CYAN_ACCENT
    p2.space_before = Pt(10)

    p3 = tf1.add_paragraph()
    p3.text = "Yoshlar Ventures Jamg'armasi uchun Maxsus Investor Pitch Deck"
    p3.font.size = Pt(14)
    p3.font.color.rgb = TEXT_GRAY
    p3.space_before = Pt(16)

    # Info pills at bottom
    badges = [
        ("Yo'nalish", "B2B SaaS / FinTech"),
        ("Veb-sayt", "https://e-code.uz"),
        ("Holati", "Ishlayotgan MVP / Traksiya"),
        ("Bozor", "O'zbekiston & Markaziy Osiyo")
    ]
    for i, (k, v) in enumerate(badges):
        bx = 0.8 + i * 2.95
        card = add_card(s1, bx, 5.7, 2.8, 1.1)
        tb = s1.shapes.add_textbox(Inches(bx + 0.15), Inches(5.8), Inches(2.5), Inches(0.9))
        t = tb.text_frame
        t.word_wrap = True
        t.margin_top = t.margin_left = t.margin_right = t.margin_bottom = 0
        pk = t.paragraphs[0]
        pk.text = k.upper()
        pk.font.size = Pt(10)
        pk.font.color.rgb = TEXT_GRAY
        pv = t.add_paragraph()
        pv.text = v
        pv.font.size = Pt(13)
        pv.font.bold = True
        pv.font.color.rgb = TEXT_WHITE
        pv.space_before = Pt(3)

    # =========================================================================
    # SLIDE 2: Muammo (Problem)
    # =========================================================================
    s2 = prs.slides.add_slide(blank_layout)
    set_bg(s2)
    add_header(s2, "Kichik va O'rta Bizneslarning 4 Ta Katta Og'rig'i")

    problems = [
        ("1. Nasiya va Qarzlarning Yo'qolishi", 
         "Qarzlar daftarga yoziladi, daftar yirtiladi yoki yo'qoladi. O'rtacha bitta do'konda oylik nasiyalarning 15-20%i kechikadi yoki qaytmay qoladi.",
         RED_ACCENT),
        ("2. Ombordagi Kamomad va O'g'rilik",
         "Qaysi tovardan qancha borligini aniq bilib bo'lmaydi. Muddati o'tgan tovarlar va ombordagi noaniq yo'qotishlar hisobiga bizneslar jiddiy zarar ko'radi.",
         ORANGE_ACCENT),
        ("3. Savdo Agentlari Ustidan Nazorat Yo'qligi",
         "Distribyutorlar agentlarining qayerda yurganini, qaysi do'konga kirganini bilolmaydi. Buyurtmalar qog'ozda olinib, kechikib yetkaziladi.",
         RED_ACCENT),
        ("4. Mavjud Dasturlar Qimmat va Murakkab",
         "1C, Jowi kabi dasturlar o'rtacha tadbirkor uchun juda murakkab, qimmat ($50-$100/oy) va o'zbek tiliga to'liq moslashmagan.",
         ORANGE_ACCENT)
    ]

    for i, (title, desc, acc_color) in enumerate(problems):
        row = i // 2
        col = i % 2
        x = 0.8 + col * 5.95
        y = 1.8 + row * 2.5
        add_card(s2, x, y, 5.75, 2.25)
        
        tb = s2.shapes.add_textbox(Inches(x + 0.3), Inches(y + 0.25), Inches(5.15), Inches(1.8))
        tf = tb.text_frame
        tf.word_wrap = True
        tf.margin_top = tf.margin_left = tf.margin_right = tf.margin_bottom = 0
        
        pt = tf.paragraphs[0]
        pt.text = title
        pt.font.size = Pt(15)
        pt.font.bold = True
        pt.font.color.rgb = acc_color
        
        pd = tf.add_paragraph()
        pd.text = desc
        pd.font.size = Pt(13)
        pd.font.color.rgb = TEXT_GRAY
        pd.space_before = Pt(8)

    # =========================================================================
    # SLIDE 3: Yechim (Solution)
    # =========================================================================
    s3 = prs.slides.add_slide(blank_layout)
    set_bg(s3)
    add_header(s3, "E-Code: Biznesni Cho'ntakdan Boshqaruvchi Yagona Ekotizim")

    solutions = [
        ("Tezkor POS Kassa", "Shtrix-kod skaner, chek printer, aralash to'lovlar (Naqd, Uzcard, Humo, Nasiya). Internet uzilsa ham to'xtovsiz OFFLINE ishlaydi.", GREEN_ACCENT),
        ("Aqlli Ombor & Tannarx", "Real vaqtdagi tovar qoldig'i, Excel import, partiya nazorati, minimal qoldiq ogohlantirishlari va filiallararo ko'chirish.", CYAN_ACCENT),
        ("E-Code Mobile Agent", "Dala savdo agentlari uchun Android ilova: Jonli GPS kuzatuv, xarita orqali marshrut nazorati, joyida buyurtma olish.", BRAND_BLUE),
        ("Telegram Bot & Analitika", "Rahbar dunyoning istalgan joyidan kunlik sof foyda, kassa tushumi va P&L hisobotlarini Telegram botdan oladi.", GREEN_ACCENT)
    ]

    for i, (title, desc, acc_color) in enumerate(solutions):
        row = i // 2
        col = i % 2
        x = 0.8 + col * 5.95
        y = 1.8 + row * 2.5
        add_card(s3, x, y, 5.75, 2.25)
        
        tb = s3.shapes.add_textbox(Inches(x + 0.3), Inches(y + 0.25), Inches(5.15), Inches(1.8))
        tf = tb.text_frame
        tf.word_wrap = True
        tf.margin_top = tf.margin_left = tf.margin_right = tf.margin_bottom = 0
        
        pt = tf.paragraphs[0]
        pt.text = title
        pt.font.size = Pt(16)
        pt.font.bold = True
        pt.font.color.rgb = acc_color
        
        pd = tf.add_paragraph()
        pd.text = desc
        pd.font.size = Pt(13)
        pd.font.color.rgb = TEXT_WHITE
        pd.space_before = Pt(8)

    # =========================================================================
    # SLIDE 4: Mahsulot Arxitekturasi va Modullar
    # =========================================================================
    s4 = prs.slides.add_slide(blank_layout)
    set_bg(s4)
    add_header(s4, "Mahsulot Arxitekturasi va O'ziga Xos Imkoniyatlar")

    modules = [
        ("Mobil Dala Agentligi (B2B)", "Savdo agenti do'konga kirib, 1 daqiqada buyurtma oladi. Eski qarzni joyida ko'radi va kassa kirimini tasdiqlaydi."),
        ("Ishlab Chiqarish Moduli", "Retseptura va kalkulyatsiya: 1 ta mahsulot tannarxini hisoblash, xom-ashyo isrofgarchiligini 0 ga tushirish."),
        ("Kuryerlik va Logistika", "Buyurtma avtomatik haydovchiga tushadi. Tovarni topshirgach, kassa avtomatik urilib, mijoz qarzi yopiladi."),
        ("Milliy To'lovlar Integratsiyasi", "Uzum, Payme, kassa integratsiyalari va O'zbekiston fiskal talablariga mos MXIK tizimi.")
    ]

    for i, (m_title, m_desc) in enumerate(modules):
        x = 0.8 + (i % 2) * 5.95
        y = 1.8 + (i // 2) * 2.5
        add_card(s4, x, y, 5.75, 2.25)
        tb = s4.shapes.add_textbox(Inches(x + 0.3), Inches(y + 0.25), Inches(5.15), Inches(1.8))
        tf = tb.text_frame
        tf.word_wrap = True
        tf.margin_top = tf.margin_left = tf.margin_right = tf.margin_bottom = 0
        pt = tf.paragraphs[0]
        pt.text = m_title
        pt.font.size = Pt(15)
        pt.font.bold = True
        pt.font.color.rgb = CYAN_ACCENT
        pd = tf.add_paragraph()
        pd.text = m_desc
        pd.font.size = Pt(13)
        pd.font.color.rgb = TEXT_GRAY
        pd.space_before = Pt(8)

    # =========================================================================
    # SLIDE 5: Bozor Hajmi (Market Size)
    # =========================================================================
    s5 = prs.slides.add_slide(blank_layout)
    set_bg(s5)
    add_header(s5, "Bozor Hajmi va Potensial (Market Size)")

    markets = [
        ("TAM: Umumiy Bozor", "550,000+", "O'zbekistonda ro'yxatdan o'tgan faol kichik va o'rta biznes sub'ektlari (Savdo, ishlab chiqarish va xizmatlar)"),
        ("SAM: Xizmat Bozorimiz", "140,000+", "Chakana va ulgurji savdo do'konlari, minimarketlar, distribyutorlar va sexlar"),
        ("SOM: Maqsadli Ulush", "3,500+", "Dastlabki 2 yilda jalb qilinadigan faol obunachilar (Oylik $100K+ MRR)")
    ]

    for i, (title, stat, desc) in enumerate(markets):
        x = 0.8 + i * 3.95
        add_card(s5, x, 1.8, 3.8, 4.8)
        tb = s5.shapes.add_textbox(Inches(x + 0.3), Inches(2.2), Inches(3.2), Inches(4.0))
        tf = tb.text_frame
        tf.word_wrap = True
        tf.margin_top = tf.margin_left = tf.margin_right = tf.margin_bottom = 0
        
        pt = tf.paragraphs[0]
        pt.text = title
        pt.font.size = Pt(14)
        pt.font.bold = True
        pt.font.color.rgb = CYAN_ACCENT
        
        ps = tf.add_paragraph()
        ps.text = stat
        ps.font.size = Pt(36)
        ps.font.bold = True
        ps.font.color.rgb = GREEN_ACCENT
        ps.space_before = Pt(15)
        
        pd = tf.add_paragraph()
        pd.text = desc
        pd.font.size = Pt(13)
        pd.font.color.rgb = TEXT_GRAY
        pd.space_before = Pt(20)

    # =========================================================================
    # SLIDE 6: Biznes Model va Tariflar (Pricing)
    # =========================================================================
    s6 = prs.slides.add_slide(blank_layout)
    set_bg(s6)
    add_header(s6, "Biznes Model: Moslashuvchan SaaS Obuna Rejasi")

    tiers = [
        ("Kichik Do'kon", "99,880 so'm/oy", "700 ta tovar, 1 kassa, 1 filial. Kichik do'konlar va butiklar uchun (kuniga 3,300 so'm)."),
        ("Boshlang'ich", "198,000 so'm/oy", "Cheksiz tovar, 5 xodim, 1 filial. O'rta supermarket va xo'jalik do'konlari."),
        ("Pro (VIP)", "308,000 so'm/oy", "Cheksiz tovar, 10 xodim, 2 filial. Tarmoqli savdo va o'sayotgan do'konlar."),
        ("Enterprise", "418,000 so'm/oy", "20 xodim, 5 filial, Cheksiz Agent va Kuryer. Distribyutor va ulgurji bazalar.")
    ]

    for i, (name, price, d) in enumerate(tiers):
        x = 0.8 + i * 2.95
        add_card(s6, x, 1.8, 2.8, 4.8)
        tb = s6.shapes.add_textbox(Inches(x + 0.2), Inches(2.1), Inches(2.4), Inches(4.2))
        tf = tb.text_frame
        tf.word_wrap = True
        tf.margin_top = tf.margin_left = tf.margin_right = tf.margin_bottom = 0
        
        pn = tf.paragraphs[0]
        pn.text = name
        pn.font.size = Pt(16)
        pn.font.bold = True
        pn.font.color.rgb = BRAND_BLUE
        
        pp = tf.add_paragraph()
        pp.text = price
        pp.font.size = Pt(16)
        pp.font.bold = True
        pp.font.color.rgb = GREEN_ACCENT
        pp.space_before = Pt(10)
        
        pd = tf.add_paragraph()
        pd.text = d
        pd.font.size = Pt(12)
        pd.font.color.rgb = TEXT_GRAY
        pd.space_before = Pt(15)

    # =========================================================================
    # SLIDE 7: Raqobat Ustunligi (Competitive Advantage)
    # =========================================================================
    s7 = prs.slides.add_slide(blank_layout)
    set_bg(s7)
    add_header(s7, "Nima Uchun Aynan E-Code? (Raqobat Ustunligi)")

    usps = [
        ("100% O'zbek Tilida & Oddiy", "Dastur Telegram kabi sodda interfeysga ega. Sotuvchi va xodimlar 15 daqiqada mustaqil ishlay oladi. Murakkab buxgalteriya so'zlari yo'q."),
        ("5 Barobar Hamyonbop", "Bozordagi xorijiy va mahalliy muqobillar oyiga $40-$100 talab qilsa, E-Code kuniga bitta somsa narxidan boshlanadi."),
        ("Offline Rejim (Internetga bog'liq emas)", "Ko'p bulutli dasturlar internet o'chsa qotib qoladi. E-Code esa uzluksiz savdo va chek chiqarishni ta'minlaydi."),
        ("O'zbekiston Realligiga Moslashuv", "Nasiya daftari, BHMga bog'langan to'lovlar, milliy to'lovlar (Payme, Uzum) va mobil dala agentlari bir tizimda birlashtirilgan.")
    ]

    for i, (title, desc) in enumerate(usps):
        row = i // 2
        col = i % 2
        x = 0.8 + col * 5.95
        y = 1.8 + row * 2.5
        add_card(s7, x, y, 5.75, 2.25)
        
        tb = s7.shapes.add_textbox(Inches(x + 0.3), Inches(y + 0.25), Inches(5.15), Inches(1.8))
        tf = tb.text_frame
        tf.word_wrap = True
        tf.margin_top = tf.margin_left = tf.margin_right = tf.margin_bottom = 0
        
        pt = tf.paragraphs[0]
        pt.text = title
        pt.font.size = Pt(15)
        pt.font.bold = True
        pt.font.color.rgb = CYAN_ACCENT
        
        pd = tf.add_paragraph()
        pd.text = desc
        pd.font.size = Pt(13)
        pd.font.color.rgb = TEXT_WHITE
        pd.space_before = Pt(8)

    # =========================================================================
    # SLIDE 8: Joriy Holat va Traksiya (Traction)
    # =========================================================================
    s8 = prs.slides.add_slide(blank_layout)
    set_bg(s8)
    add_header(s8, "Joriy Holat va Erishilgan Natijalar (Traction)")

    tractions = [
        ("Tayyor Mahsulot", "100%", "Web boshqaruv paneli, Desktop POS kassa, Android Mobile Agent APK to'liq ishlab turibdi."),
        ("To'lov Tizimlari", "Tayyor", "Uzum Bank, Payme, kassa billing tizimlari va avtomatik obuna integratsiyalangan."),
        ("Sinov Modeli", "7 Kun Bepul", "Har bir tadbirkorga xatarsiz sinab ko'rish imkoniyati yo'lga qo'yilgan."),
        ("Scalability", "Cloud-ready", "Yuzlab filiallar va minglab savdo nuqtalarini ko'tara oladigan mikroservis arxitekturasi.")
    ]

    for i, (head, val, desc) in enumerate(tractions):
        x = 0.8 + i * 2.95
        add_card(s8, x, 1.8, 2.8, 4.8)
        tb = s8.shapes.add_textbox(Inches(x + 0.2), Inches(2.2), Inches(2.4), Inches(4.0))
        tf = tb.text_frame
        tf.word_wrap = True
        tf.margin_top = tf.margin_left = tf.margin_right = tf.margin_bottom = 0
        
        ph = tf.paragraphs[0]
        ph.text = head
        ph.font.size = Pt(14)
        ph.font.bold = True
        ph.font.color.rgb = CYAN_ACCENT
        
        pv = tf.add_paragraph()
        pv.text = val
        pv.font.size = Pt(28)
        pv.font.bold = True
        pv.font.color.rgb = GREEN_ACCENT
        pv.space_before = Pt(15)
        
        pd = tf.add_paragraph()
        pd.text = desc
        pd.font.size = Pt(12)
        pd.font.color.rgb = TEXT_GRAY
        pd.space_before = Pt(20)

    # =========================================================================
    # SLIDE 9: Jamoa (Team)
    # =========================================================================
    s9 = prs.slides.add_slide(blank_layout)
    set_bg(s9)
    add_header(s9, "Tajribali va Fidoyi Jamoa")

    team = [
        ("Asoschi & Mahsulot Rahbari", "IT va biznes avtomatlashtirish sohasida tajribali, chakana savdo jarayonlarini chuqur tushunadi."),
        ("Bosh Dasturchi (Backend/Arxitektura)", "FastAPI, PostgreSQL, xavfsizlik va yirik yuklamali tizimlar mutaxassisi."),
        ("Frontend & Mobil Muhandis", "React va Android Kotlin/Flutter bo'yicha mutaxassis, qulay UX/UI yaratish ustasi."),
        ("Sotuv va Mijozlar Bilan Aloqa", "KOB segmenti bilan ishlash, do'konlarga dasturni o'rnatish va 24/7 texnik qo'llab-quvvatlash.")
    ]

    for i, (role, desc) in enumerate(team):
        x = 0.8 + (i % 2) * 5.95
        y = 1.8 + (i // 2) * 2.5
        add_card(s9, x, y, 5.75, 2.25)
        tb = s9.shapes.add_textbox(Inches(x + 0.3), Inches(y + 0.25), Inches(5.15), Inches(1.8))
        tf = tb.text_frame
        tf.word_wrap = True
        tf.margin_top = tf.margin_left = tf.margin_right = tf.margin_bottom = 0
        pt = tf.paragraphs[0]
        pt.text = role
        pt.font.size = Pt(15)
        pt.font.bold = True
        pt.font.color.rgb = BRAND_BLUE
        pd = tf.add_paragraph()
        pd.text = desc
        pd.font.size = Pt(13)
        pd.font.color.rgb = TEXT_WHITE
        pd.space_before = Pt(8)

    # =========================================================================
    # SLIDE 10: Investitsiya Maqsadi va Reja (Ask & Roadmap)
    # =========================================================================
    s10 = prs.slides.add_slide(blank_layout)
    set_bg(s10)
    add_header(s10, "Yoshlar Ventures: Investitsiya Maqsadi va Rivojlanish Rejasi")

    allocations = [
        ("50% Sotuv va Marketing", "Barcha viloyatlarda savdo agentlari tarmog'ini shakllantirish, do'konlarga bevosita yetib borish va agressiv raqamli marketing."),
        ("30% Mahsulotni Kengaytirish", "AI yordamida tovarlarni avtomatik hisoblash, talabni bashoratlash va ko'p tarmoqli dilerlik modullarini qo'shish."),
        ("20% Infratuzilma va Xizmat", "Server quvvatini oshirish, 24/7 mijozlar koll-markazini kengaytirish va xavfsizlikni kuchaytirish.")
    ]

    for i, (title, desc) in enumerate(allocations):
        y = 1.8 + i * 1.65
        add_card(s10, 0.8, y, 11.73, 1.45)
        tb = s10.shapes.add_textbox(Inches(1.1), Inches(y + 0.2), Inches(11.1), Inches(1.05))
        tf = tb.text_frame
        tf.word_wrap = True
        tf.margin_top = tf.margin_left = tf.margin_right = tf.margin_bottom = 0
        pt = tf.paragraphs[0]
        pt.text = title
        pt.font.size = Pt(16)
        pt.font.bold = True
        pt.font.color.rgb = GREEN_ACCENT
        pd = tf.add_paragraph()
        pd.text = desc
        pd.font.size = Pt(13)
        pd.font.color.rgb = TEXT_WHITE
        pd.space_before = Pt(4)

    output_path = "E-Code_Yoshlar_Ventures_Pitch_Deck.pptx"
    prs.save(output_path)
    print(f"Muvaffaqiyatli yaratildi: {output_path}")

if __name__ == "__main__":
    create_pitch_deck()
