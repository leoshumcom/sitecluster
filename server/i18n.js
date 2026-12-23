'use strict';

/**
 * 一站一语种：建站时锁定语种，全链路跟随。
 * 用户指定可选语种：英 / 西 / 法 / 阿 / 俄 / 葡 / 德 / 日 / 印地 / 韩。
 */

const LANGUAGES = [
  { code: 'en', name: '英语', native: 'English', fullName: 'English', htmlLang: 'en-US', ogLocale: 'en_US', dir: 'ltr' },
  { code: 'es', name: '西班牙语', native: 'Español', fullName: 'Spanish', htmlLang: 'es-ES', ogLocale: 'es_ES', dir: 'ltr' },
  { code: 'fr', name: '法语', native: 'Français', fullName: 'French', htmlLang: 'fr-FR', ogLocale: 'fr_FR', dir: 'ltr' },
  { code: 'ar', name: '阿拉伯语', native: 'العربية', fullName: 'Modern Standard Arabic', htmlLang: 'ar-SA', ogLocale: 'ar_SA', dir: 'rtl' },
  { code: 'ru', name: '俄语', native: 'Русский', fullName: 'Russian', htmlLang: 'ru-RU', ogLocale: 'ru_RU', dir: 'ltr' },
  { code: 'pt', name: '葡萄牙语', native: 'Português', fullName: 'Portuguese', htmlLang: 'pt-BR', ogLocale: 'pt_BR', dir: 'ltr' },
  { code: 'de', name: '德语', native: 'Deutsch', fullName: 'German', htmlLang: 'de-DE', ogLocale: 'de_DE', dir: 'ltr' },
  { code: 'ja', name: '日语', native: '日本語', fullName: 'Japanese', htmlLang: 'ja-JP', ogLocale: 'ja_JP', dir: 'ltr' },
  { code: 'hi', name: '印地语', native: 'हिन्दी', fullName: 'Hindi', htmlLang: 'hi-IN', ogLocale: 'hi_IN', dir: 'ltr' },
  { code: 'ko', name: '韩语', native: '한국어', fullName: 'Korean', htmlLang: 'ko-KR', ogLocale: 'ko_KR', dir: 'ltr' }
];

const LANG_MAP = Object.fromEntries(LANGUAGES.map((l) => [l.code, l]));

// 兼容历史演示库中可能存在的 zh 配置（不作为新站可选语种）
const LEGACY_ZH = {
  code: 'zh', name: '简体中文', native: '简体中文', fullName: 'Simplified Chinese',
  htmlLang: 'zh-CN', ogLocale: 'zh_CN', dir: 'ltr'
};

function normalizeLang(value) {
  const raw = String(value || '').trim().toLowerCase();
  if (!raw) return null;
  const base = raw.split(/[-_]/)[0];
  return LANG_MAP[base] ? base : null;
}

function legacyLang(value) {
  const base = String(value || '').trim().toLowerCase().split(/[-_]/)[0];
  return base === 'zh' ? 'zh' : null;
}

function langInfo(code) {
  return LANG_MAP[code] || (legacyLang(code) ? LEGACY_ZH : LANG_MAP.en);
}

const DICTIONARIES = {
  en: {
    products: 'Products', features: 'Certifications & Service', about: 'About Us', contact: 'Get a Quote',
    submit: 'Send Inquiry', stats: 'By the Numbers', rights: 'All rights reserved', getQuote: 'Request Quote',
    viewMore: 'Learn More', email: 'Email', phone: 'Phone', address: 'Address',
    name: 'Name', company: 'Company', requirement: 'Requirement, quantity, market...',
    inquiryTitle: 'Tell Us What You Need', inquiryDesc: 'Share your specifications and receive a quotation within 24 hours.',
    heroBadge: 'DIRECT FACTORY SUPPLY · GLOBAL DELIVERY', home: 'Home', related: 'Related Pages', faq: 'FAQ',
    specifications: 'Specifications', applications: 'Applications',
    thanksTitle: 'Inquiry received', thanksMessage: 'Thanks for reaching out. Our sales team will reply within 24 hours.',
    failTitle: 'Submission failed', failMessage: 'Please check your input and try again.'
  },
  es: {
    products: 'Productos', features: 'Certificaciones y Servicio', about: 'Sobre Nosotros', contact: 'Solicitar Presupuesto',
    submit: 'Enviar Consulta', stats: 'Cifras Clave', rights: 'Todos los derechos reservados', getQuote: 'Pedir Cotización',
    viewMore: 'Ver Más', email: 'Correo electrónico', phone: 'Teléfono', address: 'Dirección',
    name: 'Nombre', company: 'Empresa', requirement: 'Requisitos, cantidad y mercado...',
    inquiryTitle: 'Cuéntenos Qué Necesita', inquiryDesc: 'Comparta sus especificaciones y reciba una cotización en 24 horas.',
    heroBadge: 'SUMINISTRO DIRECTO DE FÁBRICA · ENTREGA GLOBAL', home: 'Inicio', related: 'Páginas Relacionadas', faq: 'Preguntas Frecuentes',
    specifications: 'Especificaciones Técnicas', applications: 'Aplicaciones',
    thanksTitle: 'Consulta recibida', thanksMessage: 'Gracias por contactarnos. Nuestro equipo comercial responderá en 24 horas.',
    failTitle: 'Error al enviar', failMessage: 'Revise los datos e inténtelo de nuevo.'
  },
  fr: {
    products: 'Produits', features: 'Certifications & Services', about: 'À Propos', contact: 'Demander un Devis',
    submit: 'Envoyer une Demande', stats: 'Chiffres Clés', rights: 'Tous droits réservés', getQuote: 'Obtenir un Devis',
    viewMore: 'En Savoir Plus', email: 'E-mail', phone: 'Téléphone', address: 'Adresse',
    name: 'Nom', company: 'Entreprise', requirement: 'Besoins, quantité et marché...',
    inquiryTitle: 'Décrivez Votre Besoin', inquiryDesc: 'Transmettez vos spécifications et recevez une proposition sous 24 heures.',
    heroBadge: 'APPROVISIONNEMENT USINE DIRECT · LIVRAISON MONDIALE', home: 'Accueil', related: 'Pages Associées', faq: 'FAQ',
    specifications: 'Spécifications Techniques', applications: 'Applications',
    thanksTitle: 'Demande reçue', thanksMessage: 'Merci de nous avoir contactés. Notre équipe commerciale répondra sous 24 heures.',
    failTitle: 'Échec de l’envoi', failMessage: 'Vérifiez vos informations et réessayez.'
  },
  ar: {
    products: 'المنتجات', features: 'الشهادات والخدمات', about: 'من نحن', contact: 'اطلب عرض سعر',
    submit: 'إرسال استفسار', stats: 'أرقامنا بالأرقام', rights: 'جميع الحقوق محفوظة', getQuote: 'طلب عرض سعر',
    viewMore: 'اعرف المزيد', email: 'البريد الإلكتروني', phone: 'الهاتف', address: 'العنوان',
    name: 'الاسم', company: 'الشركة', requirement: 'المواصفات والكمية والسوق...',
    inquiryTitle: 'أخبرنا باحتياجاتك', inquiryDesc: 'شاركنا مواصفاتك لتصلك عرض أسعار خلال 24 ساعة.',
    heroBadge: 'توريد مباشر من المصنع · تسليم عالمي', home: 'الرئيسية', related: 'صفحات ذات صلة', faq: 'الأسئلة الشائعة',
    specifications: 'المواصفات الفنية', applications: 'التطبيقات',
    thanksTitle: 'تم استلام استفسارك', thanksMessage: 'شكرًا لتواصلك معنا. سيرد فريق المبيعات خلال 24 ساعة.',
    failTitle: 'تعذّر الإرسال', failMessage: 'يرجى التحقق من البيانات والمحاولة مرة أخرى.'
  },
  ru: {
    products: 'Продукция', features: 'Сертификация и Сервис', about: 'О Компании', contact: 'Запросить Котировку',
    submit: 'Отправить Запрос', stats: 'Ключевые Показатели', rights: 'Все права защищены', getQuote: 'Получить Котировку',
    viewMore: 'Подробнее', email: 'Эл. почта', phone: 'Телефон', address: 'Адрес',
    name: 'Имя', company: 'Компания', requirement: 'Требования, объём и рынок...',
    inquiryTitle: 'Расскажите о Вашей Задаче', inquiryDesc: 'Пришлите спецификацию — подготовим коммерческое предложение в течение 24 часов.',
    heroBadge: 'Прямые Поставки с Завода · Мировая Доставка', home: 'Главная', related: 'Связанные Страницы', faq: 'Вопросы и Ответы',
    specifications: 'Технические Характеристики', applications: 'Применение',
    thanksTitle: 'Запрос получен', thanksMessage: 'Спасибо за обращение. Наш отдел продаж ответит в течение 24 часов.',
    failTitle: 'Ошибка отправки', failMessage: 'Проверьте введённые данные и повторите попытку.'
  },
  pt: {
    products: 'Produtos', features: 'Certificações e Serviços', about: 'Sobre Nós', contact: 'Solicitar Orçamento',
    submit: 'Enviar Consulta', stats: 'Números em Destaque', rights: 'Todos os direitos reservados', getQuote: 'Pedir Cotação',
    viewMore: 'Saiba Mais', email: 'E-mail', phone: 'Telefone', address: 'Endereço',
    name: 'Nome', company: 'Empresa', requirement: 'Especificações, quantidade e mercado...',
    inquiryTitle: 'Conte-nos o Que Você Precisa', inquiryDesc: 'Envie suas especificações e receba uma cotação em até 24 horas.',
    heroBadge: 'FORNECIMENTO DIRETO DE FÁBRICA · ENTREGA GLOBAL', home: 'Início', related: 'Páginas Relacionadas', faq: 'Perguntas Frequentes',
    specifications: 'Especificações Técnicas', applications: 'Aplicações',
    thanksTitle: 'Consulta recebida', thanksMessage: 'Obrigado pelo contato. Nossa equipe comercial responderá em até 24 horas.',
    failTitle: 'Falha no envio', failMessage: 'Verifique os dados e tente novamente.'
  },
  de: {
    products: 'Produkte', features: 'Zertifizierungen & Service', about: 'Über Uns', contact: 'Angebot Anfordern',
    submit: 'Anfrage Senden', stats: 'Zahlen & Fakten', rights: 'Alle Rechte vorbehalten', getQuote: 'Angebot Anfordern',
    viewMore: 'Mehr Erfahren', email: 'E-Mail', phone: 'Telefon', address: 'Adresse',
    name: 'Name', company: 'Unternehmen', requirement: 'Anforderungen, Menge und Zielmarkt...',
    inquiryTitle: 'Teilen Sie Uns Ihren Bedarf Mit', inquiryDesc: 'Senden Sie Ihre Spezifikationen und erhalten Sie innerhalb von 24 Stunden ein Angebot.',
    heroBadge: 'DIREKTABNAHME AB WERK · WELTWEITE LIEFERUNG', home: 'Startseite', related: 'Verwandte Seiten', faq: 'Häufige Fragen',
    specifications: 'Technische Spezifikationen', applications: 'Anwendungsbereiche',
    thanksTitle: 'Anfrage erhalten', thanksMessage: 'Vielen Dank für Ihre Nachricht. Unser Vertrieb meldet sich innerhalb von 24 Stunden.',
    failTitle: 'Übermittlung fehlgeschlagen', failMessage: 'Bitte prüfen Sie Ihre Angaben und versuchen Sie es erneut.'
  },
  ja: {
    products: '製品一覧', features: '認証・サービス', about: '会社概要', contact: 'お見積り依頼',
    submit: '問い合わせを送信', stats: '主要データ', rights: 'All rights reserved', getQuote: 'お見積りを依頼',
    viewMore: '詳細を見る', email: 'メールアドレス', phone: '電話番号', address: '所在地',
    name: 'お名前', company: '会社名', requirement: '仕様・数量・対象市場...',
    inquiryTitle: 'ご要件をお聞かせください', inquiryDesc: '仕様をお送りいただければ、24時間以内に見積書をご提示します。',
    heroBadge: '工場直送・世界配送', home: 'ホーム', related: '関連ページ', faq: 'よくある質問',
    specifications: '技術仕様', applications: '用途・適用分野',
    thanksTitle: 'お問い合わせを受け付けました', thanksMessage: 'お問い合わせありがとうございます。営業担当より24時間以内にご返信いたします。',
    failTitle: '送信に失敗しました', failMessage: '入力内容をご確認のうえ、再度お試しください。'
  },
  hi: {
    products: 'उत्पाद', features: 'प्रमाणन और सेवा', about: 'हमारे बारे में', contact: 'कोटेशन माँगें',
    submit: 'पूछताछ भेजें', stats: 'मुख्य आँकड़े', rights: 'सर्वाधिकार सुरक्षित', getQuote: 'कोटेशन प्राप्त करें',
    viewMore: 'और जानें', email: 'ईमेल', phone: 'फ़ोन', address: 'पता',
    name: 'नाम', company: 'कंपनी', requirement: 'आवश्यकता, मात्रा, बाज़ार...',
    inquiryTitle: 'अपनी आवश्यकता बताएँ', inquiryDesc: 'विनिर्देश भेजें, 24 घंटे में कोटेशन पाएँ।',
    heroBadge: 'कारखाना सीधा आपूर्ति', home: 'होम', related: 'संबंधित पृष्ठ', faq: 'सामान्य प्रश्न',
    specifications: 'तकनीकी विनिर्देश', applications: 'अनुप्रयोग',
    thanksTitle: 'पूछताछ प्राप्त हुई', thanksMessage: 'संपर्क करने के लिए धन्यवाद। हमारी बिक्री टीम 24 घंटे के भीतर उत्तर देगी।',
    failTitle: 'भेजने में विफल', failMessage: 'कृपया जानकारी जाँचें और पुनः प्रयास करें।'
  },
  ko: {
    products: '제품', features: '인증 및 서비스', about: '회사 소개', contact: '견적 문의',
    submit: '문의 보내기', stats: '주요 실적', rights: 'All rights reserved', getQuote: '견적 요청',
    viewMore: '자세히 보기', email: '이메일', phone: '전화번호', address: '주소',
    name: '이름', company: '회사명', requirement: '사양·수량·대상 시장...',
    inquiryTitle: '요구 사항을 알려주세요', inquiryDesc: '사양을 보내주시면 24시간 이내에 견적을 회신합니다.',
    heroBadge: '공장 직공급 · 글로벌 배송', home: '홈', related: '관련 페이지', faq: '자주 묻는 질문',
    specifications: '기술 사양', applications: '적용 분야',
    thanksTitle: '문의가 접수되었습니다', thanksMessage: '문의해 주셔서 감사합니다. 영업팀이 24시간 이내에 회신하겠습니다.',
    failTitle: '전송 실패', failMessage: '입력 내용을 확인한 후 다시 시도해 주세요.'
  },
  zh: {
    products: '核心产品', features: '资质与服务', about: '关于我们', contact: '获取报价',
    submit: '发送询盘', stats: '关键数据', rights: '版权所有', getQuote: '立即询价',
    viewMore: '了解更多', email: '邮箱', phone: '电话', address: '地址',
    name: '姓名', company: '公司', requirement: '需求、数量与目标市场',
    inquiryTitle: '告诉我们您的采购需求', inquiryDesc: '留下需求，销售团队将在 24 小时内回复报价与交期。',
    heroBadge: 'B2B 直供 · 全球交付', home: '首页', related: '相关页面', faq: '常见问题',
    specifications: '技术规格', applications: '应用场景',
    thanksTitle: '询盘已收到', thanksMessage: '感谢联系，销售团队将在 24 小时内回复。',
    failTitle: '提交失败', failMessage: '请检查输入内容后重试。'
  }
};

// E-E-A-T 证据页固定文案（10 语种 + 历史 zh）
const EVIDENCE_DICT = {
  en: { evidence: 'Evidence', factory: 'Factory & Capability', quality: 'Quality Control', certifications: 'Certifications', cases: 'Case Studies', authors: 'Team & Authors', legalName: 'Legal Entity', registration: 'Registration No.', facts: 'Verified Facts', issuer: 'Issued By', plant: 'Factory Address' },
  es: { evidence: 'Evidencia', factory: 'Fábrica y Capacidad', quality: 'Control de Calidad', certifications: 'Certificaciones', cases: 'Casos de Éxito', authors: 'Equipo y Autores', legalName: 'Entidad Legal', registration: 'N.º de Registro', facts: 'Datos Verificados', issuer: 'Emitido Por', plant: 'Dirección de Fábrica' },
  fr: { evidence: 'Preuves', factory: 'Usine et Capacités', quality: 'Contrôle Qualité', certifications: 'Certifications', cases: 'Études de Cas', authors: 'Équipe et Auteurs', legalName: 'Entité Juridique', registration: 'N° d’Enregistrement', facts: 'Faits Vérifiés', issuer: 'Délivré Par', plant: 'Adresse de l’Usine' },
  ar: { evidence: 'الإثباتات', factory: 'المصنع والقدرات', quality: 'مراقبة الجودة', certifications: 'الشهادات', cases: 'دراسات الحالة', authors: 'الفريق والمؤلفون', legalName: 'الكيان القانوني', registration: 'رقم التسجيل', facts: 'حقائق موثقة', issuer: 'جهة الإصدار', plant: 'عنوان المصنع' },
  ru: { evidence: 'Доказательства', factory: 'Завод и Мощности', quality: 'Контроль Качества', certifications: 'Сертификаты', cases: 'Кейсы', authors: 'Команда и Авторы', legalName: 'Юридическое Лицо', registration: 'Регистрационный №', facts: 'Проверенные Факты', issuer: 'Выдан', plant: 'Адрес Завода' },
  pt: { evidence: 'Evidências', factory: 'Fábrica e Capacidade', quality: 'Controle de Qualidade', certifications: 'Certificações', cases: 'Estudos de Caso', authors: 'Equipe e Autores', legalName: 'Entidade Legal', registration: 'Nº de Registro', facts: 'Dados Verificados', issuer: 'Emitido Por', plant: 'Endereço da Fábrica' },
  de: { evidence: 'Nachweise', factory: 'Werk und Kapazität', quality: 'Qualitätssicherung', certifications: 'Zertifizierungen', cases: 'Referenzfälle', authors: 'Team und Autoren', legalName: 'Rechtsträger', registration: 'Registernummer', facts: 'Verifizierte Fakten', issuer: 'Ausgestellt Von', plant: 'Werkadresse' },
  ja: { evidence: '証拠資料', factory: '工場と生産能力', quality: '品質管理', certifications: '認証・規格', cases: '導入事例', authors: 'チームと著者', legalName: '法人名', registration: '登録番号', facts: '検証済み事実', issuer: '発行機関', plant: '工場所在地' },
  hi: { evidence: 'प्रमाण', factory: 'कारखाना और क्षमता', quality: 'गुणवत्ता नियंत्रण', certifications: 'प्रमाणपत्र', cases: 'केस स्टडी', authors: 'टीम और लेखक', legalName: 'कानूनी संस्था', registration: 'पंजीकरण संख्या', facts: 'सत्यापित तथ्य', issuer: 'जारीकर्ता', plant: 'कारखाना पता' },
  ko: { evidence: '근거 자료', factory: '공장 및 생산 능력', quality: '품질 관리', certifications: '인증', cases: '적용 사례', authors: '팀 및 저자', legalName: '법인명', registration: '등록번호', facts: '검증된 사실', issuer: '발급 기관', plant: '공장 주소' },
  zh: { evidence: '资质与证据', factory: '工厂与产能', quality: '质量控制', certifications: '认证与合规', cases: '客户案例', authors: '团队与作者', legalName: '公司主体', registration: '注册号', facts: '可核验事实', issuer: '颁发机构', plant: '工厂地址' }
};
// 营销区块固定 UI 文案（10 语种 + zh），模板行业内容由模板自身提供
const MARKETING_DICT = {
  en: { concerns: 'What Buyers Check', useCases: 'Where It Is Used', proof: 'Proof & Delivery Assurance', certs: 'Certifications', getCatalog: 'View Specifications', requestSample: 'Request Free Sample', replyIn: 'Reply within 24 hours' },
  es: { concerns: 'Qué Verifica el Comprador', useCases: 'Dónde Se Utiliza', proof: 'Garantía y Entrega', certs: 'Certificaciones', getCatalog: 'Ver Especificaciones', requestSample: 'Solicitar Muestra', replyIn: 'Respuesta en 24 horas' },
  fr: { concerns: 'Critères d’Achat', useCases: 'Domaines d’Utilisation', proof: 'Preuves et Livraison', certs: 'Certifications', getCatalog: 'Voir les Spécifications', requestSample: 'Demander un Échantillon', replyIn: 'Réponse sous 24 h' },
  ar: { concerns: 'ما يتحقق منه المشتري', useCases: 'مجالات الاستخدام', proof: 'الإثباتات وضمان التسليم', certs: 'الشهادات', getCatalog: 'عرض المواصفات', requestSample: 'طلب عينة مجانية', replyIn: 'الرد خلال 24 ساعة' },
  ru: { concerns: 'Что Проверяет Покупатель', useCases: 'Сферы Применения', proof: 'Доказательства и Поставка', certs: 'Сертификация', getCatalog: 'Смотреть Характеристики', requestSample: 'Запросить Образец', replyIn: 'Ответ в течение 24 часов' },
  pt: { concerns: 'O Que o Comprador Verifica', useCases: 'Onde É Utilizado', proof: 'Comprovação e Entrega', certs: 'Certificações', getCatalog: 'Ver Especificações', requestSample: 'Solicitar Amostra', replyIn: 'Resposta em 24 horas' },
  de: { concerns: 'Worauf Einkäufer Achten', useCases: 'Einsatzbereiche', proof: 'Nachweise & Lieferung', certs: 'Zertifizierungen', getCatalog: 'Spezifikationen Ansehen', requestSample: 'Muster Anfordern', replyIn: 'Antwort innerhalb von 24 Std.' },
  ja: { concerns: '購入者が確認する点', useCases: '使用現場', proof: '実績と納品保証', certs: '認証・規格', getCatalog: '仕様を見る', requestSample: 'サンプルを依頼', replyIn: '24時間以内に返信' },
  hi: { concerns: 'खरीदार क्या जाँचते हैं', useCases: 'उपयोग के क्षेत्र', proof: 'प्रमाण और डिलीवरी', certs: 'प्रमाणपत्र', getCatalog: 'विनिर्देश देखें', requestSample: 'नमूना माँगें', replyIn: '24 घंटे में उत्तर' },
  ko: { concerns: '구매자가 확인하는 항목', useCases: '사용 분야', proof: '검증 및 납품 보장', certs: '인증', getCatalog: '사양 보기', requestSample: '샘플 요청', replyIn: '24시간 이내 회신' },
  zh: { concerns: '采购方重点关注', useCases: '典型使用场景', proof: '资质与交付保障', certs: '认证与合规', getCatalog: '查看规格参数', requestSample: '申请样品', replyIn: '24 小时内回复' }
};

function dictFor(code) {
  const base = DICTIONARIES[code] || DICTIONARIES.en;
  return { ...base, ...(EVIDENCE_DICT[code] || EVIDENCE_DICT.en), ...(MARKETING_DICT[code] || MARKETING_DICT.en) };
}

const REGIONS_EN = ['Germany', 'United States', 'United Kingdom', 'Netherlands', 'Australia', 'Canada', 'France', 'Japan', 'Singapore', 'UAE', 'Italy', 'Sweden'];
const VARIANTS_EN = ['precision', 'custom', 'OEM', 'industrial', 'wholesale', 'bulk', 'certified', 'high-tolerance', 'automated', 'heavy-duty', 'compact', 'corrosion-resistant'];
const INDUSTRIES_EN = ['automotive', 'medical device', 'aerospace', 'packaging', 'robotics', 'renewable energy', 'food processing', 'construction', 'electronics', 'logistics'];

// 各语种本地关键词回退用的目标市场与行业修饰词
const LOCAL_TERMS = {
  en: { regions: REGIONS_EN, variants: VARIANTS_EN, industries: INDUSTRIES_EN },
  es: { regions: ['Alemania', 'México', 'España', 'Colombia', 'Chile', 'Estados Unidos'], variants: ['precisión', 'personalizado', 'OEM', 'industrial', 'mayorista', 'certificado'], industries: ['automoción', 'dispositivos médicos', 'embalaje', 'robótica', 'energía renovable', 'electrónica'] },
  fr: { regions: ['Allemagne', 'France', 'Belgique', 'Suisse', 'Maroc', 'Canada'], variants: ['précision', 'sur mesure', 'OEM', 'industriel', 'gros', 'certifié'], industries: ['automobile', 'dispositifs médicaux', 'emballage', 'robotique', 'énergie renouvelable', 'électronique'] },
  ar: { regions: ['السعودية', 'الإمارات', 'مصر', 'الأردن', 'المغرب', 'قطر'], variants: ['عالي الدقة', 'حسب الطلب', 'OEM', 'صناعي', 'بالجملة', 'معتمد'], industries: ['السيارات', 'الأجهزة الطبية', 'التغليف', 'الروبوتات', 'الطاقة المتجددة', 'الإلكترونيات'] },
  ru: { regions: ['Германия', 'Россия', 'Казахстан', 'Беларусь', 'ОАЭ', 'Турция'], variants: ['прецизионный', 'по чертежам', 'OEM', 'промышленный', 'оптом', 'сертифицированный'], industries: ['автопром', 'медицинские приборы', 'упаковка', 'робототехника', 'возобновляемая энергия', 'электроника'] },
  pt: { regions: ['Brasil', 'Portugal', 'Alemanha', 'Estados Unidos', 'Angola', 'México'], variants: ['precisão', 'sob medida', 'OEM', 'industrial', 'atacado', 'certificado'], industries: ['automotivo', 'dispositivos médicos', 'embalagem', 'robótica', 'energia renovável', 'eletrônicos'] },
  de: { regions: ['Deutschland', 'Österreich', 'Schweiz', 'Niederlande', 'Frankreich', 'USA'], variants: ['präzise', 'kundenspezifisch', 'OEM', 'industriell', 'großhandel', 'zertifiziert'], industries: ['Automotive', 'Medizintechnik', 'Verpackung', 'Robotik', 'Erneuerbare Energien', 'Elektronik'] },
  ja: { regions: ['日本', 'ドイツ', 'アメリカ', '韓国', 'シンガポール', 'オーストラリア'], variants: ['高精度', 'カスタム', 'OEM', '産業用', '卸売', '認証済み'], industries: ['自動車', '医療機器', '包装', 'ロボット', '再生可能エネルギー', '電子機器'] },
  hi: { regions: ['भारत', 'जर्मनी', 'संयुक्त राज्य', 'सऊदी अरब', 'सिंगापुर', 'ऑस्ट्रेलिया'], variants: ['सटीक', 'कस्टम', 'OEM', 'औद्योगिक', 'थोक', 'प्रमाणित'], industries: ['ऑटोमोटिव', 'चिकित्सा उपकरण', 'पैकेजिंग', 'रोबोटिक्स', 'नवीकरणीय ऊर्जा', 'इलेक्ट्रॉनिक्स'] },
  ko: { regions: ['대한민국', '독일', '미국', '일본', '싱가포르', '아랍에미리트'], variants: ['정밀', '맞춤 제작', 'OEM', '산업용', '도매', '인증'], industries: ['자동차', '의료기기', '포장', '로봇공학', '신재생에너지', '전자'] }
};

function localTerms(code) {
  return LOCAL_TERMS[code] || LOCAL_TERMS.en;
}

// 本地关键词回退模板：确保无 AI Key 时关键词仍属于站点语种
const LOCAL_KEYWORD_TEMPLATES = {
  en: {
    pillar: ['{base} buyer guide', '{base} suppliers & manufacturers'],
    cluster: ['{variant} {base} specifications', '{base} sourcing checklist'],
    product: ['custom {base} for {industry}', 'OEM {base} {variant}'],
    region: ['{base} supplier in {region}', '{base} exporter to {region}'],
    article: ['how to choose {base} for {industry}', '{base} cost breakdown and lead time'],
    faq: ['{base} FAQ: MOQ, certification and delivery', 'common {base} defects and how to avoid them']
  },
  es: {
    pillar: ['Guía de compra de {base}', 'Fabricantes y proveedores de {base}'],
    cluster: ['{base} {variant}: especificaciones', 'Lista de verificación para comprar {base}'],
    product: ['{base} {variant} para {industry}', 'Fabricante OEM de {base}'],
    region: ['Proveedor de {base} en {region}', 'Exportador de {base} a {region}'],
    article: ['Cómo elegir {base} para {industry}', 'Coste y plazo de entrega de {base}'],
    faq: ['Preguntas frecuentes sobre {base}: MOQ y certificaciones', 'Cómo verificar la calidad de {base}']
  },
  fr: {
    pillar: ['Guide d’achat {base}', 'Fabricants et fournisseurs de {base}'],
    cluster: ['{base} {variant} : spécifications', 'Checklist d’approvisionnement {base}'],
    product: ['{base} {variant} pour {industry}', 'Fabricant OEM de {base}'],
    region: ['Fournisseur de {base} en {region}', 'Exportateur de {base} vers {region}'],
    article: ['Comment choisir {base} pour {industry}', 'Coût et délai de livraison de {base}'],
    faq: ['FAQ {base} : MOQ, certifications et délais', 'Comment contrôler la qualité de {base}']
  },
  ar: {
    pillar: ['دليل شراء {base}', 'مصنعو وموردو {base}'],
    cluster: ['{base} {variant}: المواصفات الفنية', 'قائمة فحص توريد {base}'],
    product: ['{base} {variant} لتطبيقات {industry}', 'شركة تصنيع OEM لـ {base}'],
    region: ['مورّد {base} في {region}', 'مُصدّر {base} إلى {region}'],
    article: ['كيف تختار {base} لقطاع {industry}', 'تحليل تكلفة ومهلة تسليم {base}'],
    faq: ['الأسئلة الشائعة حول {base}: الحد الأدنى للطلب والشهادات', 'كيف تتحقق من جودة {base}']
  },
  ru: {
    pillar: ['Руководство по закупке {base}', 'Производители и поставщики {base}'],
    cluster: ['{base} {variant}: технические характеристики', 'Чек-лист закупки {base}'],
    product: ['{base} {variant} для {industry}', 'Производитель OEM {base}'],
    region: ['Поставщик {base} в {region}', 'Экспортёр {base} в {region}'],
    article: ['Как выбрать {base} для {industry}', 'Стоимость и сроки поставки {base}'],
    faq: ['Вопросы о {base}: минимальный заказ и сертификация', 'Как проверить качество {base}']
  },
  pt: {
    pillar: ['Guia de compra de {base}', 'Fabricantes e fornecedores de {base}'],
    cluster: ['{base} {variant}: especificações', 'Checklist de aquisição de {base}'],
    product: ['{base} {variant} para {industry}', 'Fabricante OEM de {base}'],
    region: ['Fornecedor de {base} em {region}', 'Exportador de {base} para {region}'],
    article: ['Como escolher {base} para {industry}', 'Custo e prazo de entrega de {base}'],
    faq: ['Perguntas frequentes sobre {base}: MOQ e certificações', 'Como verificar a qualidade de {base}']
  },
  de: {
    pillar: ['Einkaufsleitfaden für {base}', 'Hersteller und Lieferanten von {base}'],
    cluster: ['{base} {variant}: Technische Daten', 'Checkliste für die Beschaffung von {base}'],
    product: ['{base} {variant} für {industry}', 'OEM-Hersteller für {base}'],
    region: ['Lieferant für {base} in {region}', 'Exporteur von {base} nach {region}'],
    article: ['Auswahlkriterien für {base} in {industry}', 'Kosten und Lieferzeit von {base}'],
    faq: ['Häufige Fragen zu {base}: Mindestbestellmenge und Zertifikate', 'Qualitätsprüfung bei {base}']
  },
  ja: {
    pillar: ['{base} 選定ガイド', '{base} メーカー・サプライヤー一覧'],
    cluster: ['{base} {variant} の仕様', '{base} 調達チェックリスト'],
    product: ['{industry} 向け {base} {variant}', '{base} OEM 製造'],
    region: ['{region} の {base} サプライヤー', '{region} 向け {base} 輸出'],
    article: ['{industry} における {base} の選び方', '{base} のコストと納期'],
    faq: ['{base} よくある質問：MOQ・認証・納期', '{base} の品質確認方法']
  },
  hi: {
    pillar: ['{base} खरीद मार्गदर्शिका', '{base} निर्माता और आपूर्तिकर्ता'],
    cluster: ['{base} {variant}: तकनीकी विनिर्देश', '{base} खरीद जाँच सूची'],
    product: ['{industry} के लिए {base} {variant}', '{base} OEM निर्माता'],
    region: ['{region} में {base} आपूर्तिकर्ता', '{region} को {base} निर्यातक'],
    article: ['{industry} के लिए {base} कैसे चुनें', '{base} की लागत और डिलीवरी समय'],
    faq: ['{base} सामान्य प्रश्न: MOQ और प्रमाणन', '{base} की गुणवत्ता कैसे सत्यापित करें']
  },
  ko: {
    pillar: ['{base} 구매 가이드', '{base} 제조사 및 공급업체'],
    cluster: ['{base} {variant} 기술 사양', '{base} 소싱 체크리스트'],
    product: ['{industry}용 {base} {variant}', '{base} OEM 제조'],
    region: ['{region}의 {base} 공급업체', '{region} 수출용 {base}'],
    article: ['{industry}에 적합한 {base} 선택 방법', '{base} 원가 및 납기 분석'],
    faq: ['{base} 자주 묻는 질문: MOQ 및 인증', '{base} 품질 검증 방법']
  }
};

function localKeywordTemplate(code) {
  return LOCAL_KEYWORD_TEMPLATES[code] || LOCAL_KEYWORD_TEMPLATES.en;
}

// 本地大纲标题（无 AI Key 时按站点语种输出正确语言的小标题与 FAQ）
const LOCAL_OUTLINE = {
  en: { heads: ['Technical Specifications & Selection Criteria', 'Supplier Qualification & Quality Control', 'Applications & Delivery Cases', 'Pricing, Lead Time & Buying Checklist'], faqQ: ['What is the typical MOQ for {kw}?', 'How do I verify a {kw} supplier?', 'What certifications and lead times apply to {kw}?'] },
  es: { heads: ['Especificaciones Técnicas y Criterios de Selección', 'Calificación del Proveedor y Control de Calidad', 'Aplicaciones y Casos de Entrega', 'Precio, Plazo y Lista de Compra'], faqQ: ['¿Cuál es el MOQ habitual de {kw}?', '¿Cómo verifico a un proveedor de {kw}?', '¿Qué certificaciones y plazos se aplican a {kw}?'] },
  fr: { heads: ['Spécifications Techniques et Critères de Choix', 'Qualification du Fournisseur et Contrôle Qualité', 'Applications et Cas de Livraison', 'Prix, Délais et Liste d’Achat'], faqQ: ['Quel est le MOQ habituel pour {kw} ?', 'Comment vérifier un fournisseur de {kw} ?', 'Quelles certifications et délais s’appliquent à {kw} ?'] },
  ar: { heads: ['المواصفات الفنية ومعايير الاختيار', 'تأهيل المورّد ومراقبة الجودة', 'التطبيقات وحالات التسليم', 'الأسعار ومهلة التسليم وقائمة الشراء'], faqQ: ['ما هو الحد الأدنى للطلب لـ {kw}؟', 'كيف أتحقق من مورّد {kw}؟', 'ما الشهادات ومهل التسليم المطبّقة على {kw}؟'] },
  ru: { heads: ['Технические характеристики и критерии выбора', 'Квалификация поставщика и контроль качества', 'Применение и случаи поставки', 'Цена, сроки и чек-лист закупки'], faqQ: ['Каков минимальный заказ для {kw}?', 'Как проверить поставщика {kw}?', 'Какие сертификаты и сроки действуют для {kw}?'] },
  pt: { heads: ['Especificações Técnicas e Critérios de Seleção', 'Qualificação do Fornecedor e Controle de Qualidade', 'Aplicações e Casos de Entrega', 'Preço, Prazo e Checklist de Compra'], faqQ: ['Qual é o MOQ típico de {kw}?', 'Como verificar um fornecedor de {kw}?', 'Quais certificações e prazos se aplicam a {kw}?'] },
  de: { heads: ['Technische Spezifikationen und Auswahlkriterien', 'Lieferantenqualifizierung und Qualitätssicherung', 'Anwendungsbereiche und Lieferfälle', 'Preis, Lieferzeit und Einkaufs-Checkliste'], faqQ: ['Wie hoch ist die Mindestbestellmenge für {kw}?', 'Wie prüfe ich einen Lieferanten für {kw}?', 'Welche Zertifikate und Lieferzeiten gelten für {kw}?'] },
  ja: { heads: ['技術仕様と選定基準', 'サプライヤー審査と品質管理', '用途と納入事例', '価格・納期と調達チェックリスト'], faqQ: ['{kw} の最小発注数量は？', '{kw} のサプライヤーをどう確認すればよいですか？', '{kw} に適用される認証と納期は？'] },
  hi: { heads: ['तकनीकी विनिर्देश और चयन मानदंड', 'आपूर्तिकर्ता योग्यता और गुणवत्ता नियंत्रण', 'अनुप्रयोग और डिलीवरी मामले', 'मूल्य, डिलीवरी समय और खरीद जाँच सूची'], faqQ: ['{kw} के लिए सामान्य न्यूनतम ऑर्डर मात्रा क्या है?', '{kw} आपूर्तिकर्ता की जाँच कैसे करें?', '{kw} पर कौन से प्रमाणन और डिलीवरी समय लागू होते हैं?'] },
  ko: { heads: ['기술 사양 및 선정 기준', '공급업체 검증 및 품질 관리', '적용 분야 및 납품 사례', '가격·납기 및 구매 체크리스트'], faqQ: ['{kw}의 일반적인 최소 주문 수량은?', '{kw} 공급업체를 어떻게 검증하나요?', '{kw}에 적용되는 인증과 납기는 무엇인가요?'] },
  zh: { heads: ['技术规格与选型标准', '供应商资质与质控流程', '应用场景与交付案例', '报价、交期与采购建议'], faqQ: ['{kw} 的最小起订量是多少？', '如何验证 {kw} 的供应商资质？', '{kw} 的标准交期和认证有哪些？'] }
};

function localOutlineData(code) {
  return LOCAL_OUTLINE[code] || LOCAL_OUTLINE.en;
}

const LOCAL_ANSWER_VARIANTS = {
  en: { answer: 'For {kw}, {v}; {brand} supports this end to end.', variants: ['confirm drawings and acceptance criteria first, then review the production slot and QC report', 'verify MOQ, packaging method and third-party inspection arrangement against order volume', 'request destination customs documents and batch traceability records for repeat orders'] },
  es: { answer: 'Para {kw}, {v}; {brand} ofrece soporte integral.', variants: ['confirme primero los planos y criterios de aceptación, y luego revise el calendario de producción y el informe de QC', 'verifique el MOQ, el embalaje y la inspección de terceros según el volumen del pedido', 'solicite los documentos de aduana de destino y los registros de trazabilidad por lote'] },
  fr: { answer: 'Pour {kw}, {v} ; {brand} assure un accompagnement complet.', variants: ['confirmez d’abord les plans et critères d’acceptation, puis vérifiez le créneau de production et le rapport QC', 'validez le MOQ, le conditionnement et le contrôle tiers selon le volume de commande', 'demandez les documents douaniers de destination et la traçabilité par lot'] },
  ar: { answer: 'بالنسبة إلى {kw}، {v}؛ وتوفر {brand} الدعم الكامل.', variants: ['أكّد الرسومات ومعايير القبول أولًا، ثم راجع جدول الإنتاج وتقرير مراقبة الجودة', 'تحقق من الحد الأدنى للطلب والتغليف وترتيبات الفحص من طرف ثالث حسب حجم الطلب', 'اطلب مستندات التخليص الجمركي وسجلات تتبع الدفعة للطلبات المتكررة'] },
  ru: { answer: 'Для {kw} {v}; {brand} обеспечивает полную поддержку.', variants: ['сначала подтвердите чертежи и критерии приёмки, затем уточните график производства и отчёт ОТК', 'проверьте минимальный заказ, упаковку и независимый контроль по объёму партии', 'запросите таможенные документы страны назначения и прослеживаемость партий'] },
  pt: { answer: 'Para {kw}, {v}; {brand} oferece suporte completo.', variants: ['confirme primeiro os desenhos e critérios de aceitação, depois verifique a agenda de produção e o relatório de QC', 'valide o MOQ, a embalagem e a inspeção por terceiros conforme o volume do pedido', 'solicite os documentos aduaneiros de destino e o rastreio por lote'] },
  de: { answer: 'Für {kw} gilt: {v}; {brand} begleitet den Prozess durchgängig.', variants: ['bestätigen Sie zuerst Zeichnungen und Abnahmekriterien, dann Fertigungsfenster und QC-Bericht', 'prüfen Sie Mindestbestellmenge, Verpackung und Fremdprüfung anhand der Auftragsmenge', 'fordern Sie Zollpapiere des Zielmarkts und Chargenrückverfolgbarkeit für Folgebestellungen an'] },
  ja: { answer: '{kw} については、{v}。{brand} は一貫して対応いたします。', variants: ['まず図面と受入基準を確認し、その後製造スロットと品質検査報告書を確認してください', '注文数量に応じて最小発注数量、梱包方法、第三者検査の手配を確認してください', '輸出先の通関書類とロットトレーサビリティ記録をご請求ください'] },
  hi: { answer: '{kw} के लिए {v}; {brand} पूर्ण सहायता प्रदान करता है।', variants: ['पहले चित्र और स्वीकृति मानदंड की पुष्टि करें, फिर उत्पादन समय और गुणवत्ता रिपोर्ट जाँचें', 'ऑर्डर मात्रा के अनुसार न्यूनतम ऑर्डर, पैकेजिंग और तीसरे पक्ष के निरीक्षण की जाँच करें', 'गंतव्य के सीमा शुल्क दस्तावेज़ और बैच ट्रेसेबिलिटी रिकॉर्ड माँगें'] },
  ko: { answer: '{kw}의 경우 {v}; {brand}가 전 과정 지원합니다.', variants: ['먼저 도면과 합격 기준을 확인한 뒤 생산 일정과 품질 검사 보고서를 점검하십시오', '주문 수량에 따라 최소 주문 수량, 포장 방식, 제3자 검사 조건을 확인하십시오', '목적지 통관 서류와 로트 추적 기록을 요청하십시오'] },
  zh: { answer: '针对 {kw}，建议{v}；{brand} 提供对应支持。', variants: ['先确认规格图纸与验收标准，再核对排产周期与质检报告', '按订单量确认最小起订量、包装方式与第三方检验安排', '提供目的港清关单证与批次追溯记录，便于后续复购'] }
};

function localAnswerData(code) {
  return LOCAL_ANSWER_VARIANTS[code] || LOCAL_ANSWER_VARIANTS.en;
}

// 非英语站点未提供站点级文案时，用目标语种中性 B2B 文案兜底，避免模板英文残留
const LOCALIZED_TEMPLATE_COPY = {
  es: {
    tagline: 'Suministro directo de fábrica con entrega global', heroTitle: 'Suministro Industrial Confiable para Compradores B2B',
    heroSubtitle: 'Especificaciones verificadas, control de calidad por lote y entrega coordinada para pedidos de exportación.',
    about: 'Trabajamos con compradores industriales y distribuidores en todo el mundo, combinando capacidad de producción, documentación técnica y seguimiento de pedidos.',
    features: ['Inspección de entrada y por proceso', 'Documentación técnica y certificados', 'Embalaje conforme a normas de exportación', 'Gestión de pedidos con contacto único'],
    stats: [{ value: '24h', label: 'Respuesta técnica' }, { value: '100%', label: 'Trazabilidad por lote' }, { value: 'OEM', label: 'Producción a medida' }, { value: 'Global', label: 'Cobertura de entrega' }],
    seoTitle: 'Fabricante y Proveedor B2B · Suministro Industrial Directo', seoDescription: 'Suministro directo de fábrica con especificaciones verificadas, control de calidad y entrega global para compradores B2B.'
  },
  fr: {
    tagline: 'Approvisionnement usine direct · Livraison mondiale', heroTitle: 'Approvisionnement Industriel Fiable pour Acheteurs B2B',
    heroSubtitle: 'Spécifications vérifiées, contrôle qualité par lot et logistique coordonnée pour vos commandes d’exportation.',
    about: 'Nous accompagnons les acheteurs industriels et distributeurs dans le monde entier avec une capacité de production documentée et un suivi de commande rigoureux.',
    features: ['Contrôle à la réception et en cours de fabrication', 'Documents techniques et certificats', 'Emballage conforme aux exigences d’export', 'Interlocuteur unique pour chaque commande'],
    stats: [{ value: '24h', label: 'Réponse technique' }, { value: '100%', label: 'Traçabilité des lots' }, { value: 'OEM', label: 'Fabrication sur mesure' }, { value: 'Monde', label: 'Couverture logistique' }],
    seoTitle: 'Fabricant et Fournisseur B2B · Approvisionnement Industriel Direct', seoDescription: 'Approvisionnement direct usine avec spécifications vérifiées, contrôle qualité et livraison mondiale pour acheteurs B2B.'
  },
  ar: {
    tagline: 'توريد مباشر من المصنع · تسليم عالمي', heroTitle: 'توريد صناعي موثوق للمشترين B2B',
    heroSubtitle: 'مواصفات موثّقة ومراقبة جودة لكل دفعة وتنسيق شحن للطلبات التصديرية.',
    about: 'نعمل مع المشترين الصناعيين والموزعين حول العالم، ونجمع بين القدرة الإنتاجية والوثائق الفنية ومتابعة الطلبات بدقة.',
    features: ['فحص المواد الواردة وأثناء التصنيع', 'وثائق فنية وشهادات مطابقة', 'تغليف مطابق لمتطلبات التصدير', 'مسؤول متابعة واحد لكل طلب'],
    stats: [{ value: '24 ساعة', label: 'الرد الفني' }, { value: '100%', label: 'تتبع الدفعات' }, { value: 'OEM', label: 'إنتاج حسب الطلب' }, { value: 'عالمي', label: 'نطاق التسليم' }],
    seoTitle: 'مصنع ومورّد B2B · توريد صناعي مباشر', seoDescription: 'توريد مباشر من المصنع بمواصفات موثّقة ومراقبة جودة وتسليم عالمي للمشترين B2B.'
  },
  ru: {
    tagline: 'Прямые поставки с завода · Мировая доставка', heroTitle: 'Надёжные Промышленные Поставки для B2B-Покупателей',
    heroSubtitle: 'Подтверждённые спецификации, контроль качества и экспортная логистика.',
    about: 'Мы работаем с промышленными покупателями и дистрибьюторами по всему миру, объединяя производственные мощности, техническую документацию и контроль исполнения заказов.',
    features: ['Входной и процессный контроль', 'Техдокументация и сертификаты', 'Экспортная упаковка', 'Персональный менеджер'],
    stats: [{ value: '24 ч', label: 'Технический ответ' }, { value: '100%', label: 'Прослеживаемость партий' }, { value: 'OEM', label: 'Производство по чертежам' }, { value: 'Мир', label: 'География поставок' }],
    seoTitle: 'Производитель и поставщик B2B · Прямые промышленные поставки', seoDescription: 'Прямые поставки с завода с подтверждёнными спецификациями, контролем качества и мировой доставкой для B2B.'
  },
  pt: {
    tagline: 'Fornecimento direto de fábrica · Entrega global', heroTitle: 'Fornecimento Industrial Confiável para Compradores B2B',
    heroSubtitle: 'Especificações verificadas, controle de qualidade por lote e logística coordenada para pedidos de exportação.',
    about: 'Atendemos compradores industriais e distribuidores em todo o mundo, combinando capacidade produtiva, documentação técnica e acompanhamento rigoroso de pedidos.',
    features: ['Inspeção de entrada e durante a produção', 'Documentação técnica e certificados', 'Embalagem conforme exigências de exportação', 'Atendimento dedicado por pedido'],
    stats: [{ value: '24h', label: 'Resposta técnica' }, { value: '100%', label: 'Rastreio por lote' }, { value: 'OEM', label: 'Produção sob medida' }, { value: 'Global', label: 'Cobertura de entrega' }],
    seoTitle: 'Fabricante e Fornecedor B2B · Fornecimento Industrial Direto', seoDescription: 'Fornecimento direto de fábrica com especificações verificadas, controle de qualidade e entrega global para compradores B2B.'
  },
  de: {
    tagline: 'Direktabnahme ab Werk · Weltweite Lieferung', heroTitle: 'Zuverlässige Industriebelieferung für B2B-Einkäufer',
    heroSubtitle: 'Verifizierte Spezifikationen, chargenbezogene Qualitätssicherung und koordinierte Logistik für Exportaufträge.',
    about: 'Wir beliefern industrielle Einkäufer und Händler weltweit und verbinden Fertigungskapazität, technische Dokumentation und verlässliche Auftragsabwicklung.',
    features: ['Eingangs- und Prozessprüfung', 'Technische Dokumentation und Zertifikate', 'Exportgerechte Verpackung', 'Fester Ansprechpartner je Auftrag'],
    stats: [{ value: '24 h', label: 'Technische Rückmeldung' }, { value: '100%', label: 'Chargenrückverfolgung' }, { value: 'OEM', label: 'Fertigung nach Zeichnung' }, { value: 'Weltweit', label: 'Lieferabdeckung' }],
    seoTitle: 'B2B-Hersteller und Lieferant · Direkte Industriebelieferung', seoDescription: 'Direktabnahme ab Werk mit verifizierten Spezifikationen, Qualitätssicherung und weltweiter Lieferung für B2B-Einkäufer.'
  },
  ja: {
    tagline: '工場直送・世界配送', heroTitle: 'B2B 調達向けの信頼できる産業供給',
    heroSubtitle: '確認済み仕様、ロットごとの品質管理、輸出注文に合わせた配送調整を提供します。',
    about: '当社は世界中の産業企業および販売代理店向けに、製造能力・技術文書・注文管理を一貫してご提供します。',
    features: ['受入検査および工程内検査', '技術資料と認証書類の完備', '輸出向け梱包仕様への対応', '注文ごとの専任担当者'],
    stats: [{ value: '24時間', label: '技術回答' }, { value: '100%', label: 'ロット追跡' }, { value: 'OEM', label: '図面ベース製造' }, { value: '世界', label: '配送網' }],
    seoTitle: 'B2B メーカー・サプライヤー · 工場直送の産業供給', seoDescription: '確認済み仕様と品質管理、世界配送を備えた工場直送の B2B 産業供給。'
  },
  hi: {
    tagline: 'कारखाना सीधा आपूर्ति', heroTitle: 'B2B खरीदारों के लिए विश्वसनीय औद्योगिक आपूर्ति',
    heroSubtitle: 'सत्यापित विनिर्देश, बैच QC और निर्यात डिलीवरी।',
    about: 'औद्योगिक खरीदारों के लिए उत्पादन, तकनीकी दस्तावेज़ और ऑर्डर ट्रैकिंग।',
    features: ['गुणवत्ता जाँच', 'तकनीकी दस्तावेज़', 'निर्यात पैक', 'समर्पित सहायता'],
    stats: [{ value: '24h', label: 'उत्तर' }, { value: '100%', label: 'बैच ट्रैक' }, { value: 'OEM', label: 'कस्टम' }, { value: 'Global', label: 'डिलीवरी' }],
    seoTitle: 'B2B निर्माता और आपूर्तिकर्ता · सीधी औद्योगिक आपूर्ति', seoDescription: 'सत्यापित विनिर्देश, गुणवत्ता नियंत्रण और वैश्विक डिलीवरी के साथ कारखाने से सीधी B2B आपूर्ति।'
  },
  ko: {
    tagline: '공장 직공급 · 글로벌 배송', heroTitle: 'B2B 구매자를 위한 신뢰성 있는 산업 공급',
    heroSubtitle: '검증된 사양, 로트별 품질 관리, 수출 주문에 맞춘 물류 조율을 제공합니다.',
    about: '전 세계 산업 구매자 및 유통업체에 생산 역량, 기술 문서, 주문 추적을 일관되게 지원합니다.',
    features: ['입고 및 공정 검사', '기술 문서 및 인증 서류', '수출 요건에 맞춘 포장', '주문별 전담 담당자'],
    stats: [{ value: '24시간', label: '기술 회신' }, { value: '100%', label: '로트 추적' }, { value: 'OEM', label: '도면 맞춤 생산' }, { value: '글로벌', label: '배송 범위' }],
    seoTitle: 'B2B 제조사 및 공급업체 · 공장 직공급 산업 공급', seoDescription: '검증된 사양, 품질 관리, 글로벌 배송을 갖춘 공장 직공급 B2B 산업 공급.'
  }
};

function localizedTemplateCopy(code) {
  return LOCALIZED_TEMPLATE_COPY[code] || null;
}

// 语种一致性检测：拦住「正文英文 / 外壳目标语种」的跨语种占位
const SIGNALS = {
  ja: { re: /[\u3040-\u30ff\u4e00-\u9fff]/g, words: ['仕様', '納期', '品質', '認証', '製造', '供給'] },
  ko: { re: /[\uac00-\ud7af]/g, words: ['사양', '납기', '품질', '인증', '제조', '공급'] },
  ru: { re: /[\u0400-\u04ff]/g, words: ['качество', 'сроки', 'поставк', 'сертификат', 'производств', 'спецификац'] },
  ar: { re: /[\u0600-\u06ff]/g, words: ['الجودة', 'التسليم', 'المواصفات', 'الشهادات', 'التصنيع', 'التوريد'] },
  hi: { re: /[\u0900-\u097f]/g, words: ['गुणवत्ता', 'डिलीवरी', 'विनिर्देश', 'प्रमाणन', 'निर्माण', 'आपूर्ति'] },
  de: { re: null, words: ['und', 'für', 'mit', 'der', 'die', 'das', 'qualität', 'lieferzeit', 'spezifikation', 'zertifikat'] },
  fr: { re: null, words: ['les', 'des', 'pour', 'avec', 'qualité', 'délai', 'spécification', 'certification', 'fournisseur'] },
  es: { re: null, words: ['los', 'las', 'para', 'con', 'calidad', 'plazo', 'especificaciones', 'certificación', 'proveedor'] },
  pt: { re: null, words: ['os', 'as', 'para', 'com', 'qualidade', 'prazo', 'especificações', 'certificação', 'fornecedor'] },
  en: { re: null, words: ['the', 'and', 'for', 'with', 'quality', 'lead time', 'specification', 'certification', 'supplier'] }
};

function checkLanguageConsistency(text, code) {
  const body = String(text || '').trim();
  if (!body) return { ok: false, score: 0, reason: '正文为空' };
  const info = langInfo(code);
  const sig = SIGNALS[code];
  const lower = body.toLowerCase();
  const enWords = SIGNALS.en.words;
  const hits = (words) => words.reduce((n, w) => n + ((lower.match(new RegExp(escapeRe(w), 'g')) || []).length), 0);
  const enHits = hits(enWords);

  if (code === 'zh') {
    const cjk = (body.match(/[\u4e00-\u9fff]/g) || []).length;
    const score = cjk / Math.max(1, body.length);
    return { ok: score >= 0.08, score: Number(score.toFixed(3)), reason: score >= 0.08 ? '' : '正文非简体中文' };
  }
  if (sig.re) {
    const matched = (body.match(sig.re) || []).length;
    const ratio = matched / Math.max(1, body.replace(/\s+/g, '').length);
    const ownHits = hits(sig.words);
    const ok = ratio >= 0.06 || ownHits >= 2;
    return { ok, score: Number((ratio + Math.min(ownHits, 8) * 0.02).toFixed(3)), reason: ok ? '' : `正文缺少${info.name}文字` };
  }
  const ownHits = hits(sig.words);
  // 拉丁语系：目标语高频词须明显多于英语高频词；英语站则要求英文信号存在
  const ok = code === 'en'
    ? enHits >= 1 || /\b(the|and|for|with|supplier|quality)\b/i.test(body)
    : ownHits >= 2 && ownHits >= enHits;
  const score = ownHits / Math.max(1, ownHits + enHits);
  return { ok, score: Number(score.toFixed(3)), reason: ok ? '' : `正文疑似英语占位，与站点语种 ${info.name} 不符` };
}

function escapeRe(s) {
  return String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

module.exports = {
  LANGUAGES, LANG_MAP, normalizeLang, legacyLang, langInfo, dictFor,
  localTerms, localKeywordTemplate, localOutlineData, localAnswerData, localizedTemplateCopy, checkLanguageConsistency
};
