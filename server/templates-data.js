'use strict';

// B2B 营销型站点模板（10 套，英文行业内容 + 10 语种 UI 外壳）
// 每套模板聚焦：分类菜单、Hero 双按钮与信任条、买家关注点、使用场景、认证证据、FAQ、询盘转化。
// 数值/认证为演示占位，真实上线请替换为 private/ 中经核验的事实。

const BUILTIN_TEMPLATES = [
  {
    id: 'manufacturing',
    name: '精密制造出海站',
    industry: '工业制造 / 机械装备',
    description: 'CNC/OEM 工厂：公差、认证、交期与 rapid quote 全链路转化',
    config: {
      brand: 'NovaPrecision', lang: 'en', theme: '#1d4ed8', accent: '#0ea5e9',
      tagline: 'Precision Manufacturing Partner for Global OEMs',
      heroBadge: 'ISO 9001 & IATF 16949 · 40+ EXPORT COUNTRIES',
      heroTitle: 'Engineered to Tolerance. Built for Scale.',
      heroSubtitle: 'CNC machining, sheet metal and OEM assembly with ±0.005 mm tolerance, full traceability and 15-day lead time.',
      heroPoints: ['±0.005 mm inspected tolerance', '24h rapid quotation', 'MOQ from 50 pcs'],
      heroPrimary: { label: 'Get Free Quote', href: '#contact' },
      heroSecondary: { label: 'View Capabilities', href: '#products' },
      nav: [
        { label: 'Products', href: '#products', items: ['5-Axis CNC Parts', 'Sheet Metal', 'OEM Assemblies'] },
        { label: 'Applications', href: '#use-cases', items: ['Automotive', 'Medical Device', 'Automation'] },
        { label: 'Quality', href: '#proof', items: ['Certifications', 'Inspection'] },
        { label: 'Get Quote', href: '#contact' }
      ],
      concerns: [
        { title: 'Dimensional Accuracy', text: 'CMM inspection reports with every shipment; first-article approval before mass production.' },
        { title: 'Material & Traceability', text: 'Mill certificates for aluminum, steel and titanium; batch-linked QC records.' },
        { title: 'Lead Time Risk', text: '15-day standard dispatch, 72h prototype turnaround and buffer stock for repeat orders.' }
      ],
      useCases: [
        { title: 'Automotive & Mobility', text: 'Powertrain brackets, jigs and fixture components under IATF 16949.' },
        { title: 'Medical & Lab Equipment', text: 'Cleanroom-compatible machined housings with full material traceability.' },
        { title: 'Factory Automation', text: 'High-mix aluminum frames, sensor mounts and conveyor modules.' }
      ],
      products: [
        { name: '5-Axis CNC Components', desc: 'Complex geometries in aluminum, steel and titanium.', spec: '±0.005 mm', moq: '50 pcs', badge: 'IATF 16949' },
        { name: 'Precision Sheet Metal', desc: 'Laser cutting, bending, welding and surface finishing.', spec: '0.5–8 mm', moq: '100 pcs', badge: 'ISO 9001' },
        { name: 'OEM Sub-Assemblies', desc: 'Turnkey assembly with functional and leakage testing.', spec: 'Full traceability', moq: '200 sets' }
      ],
      stats: [{ value: '18+', label: 'Years' }, { value: '40+', label: 'Countries' }, { value: '12,000 m²', label: 'Plant' }, { value: '99.2%', label: 'On-time' }],
      certs: ['ISO 9001:2015', 'IATF 16949', 'RoHS', 'REACH'],
      proof: [
        { title: 'In-House Metrology', text: 'CMM, optical comparator and roughness testers calibrated annually.' },
        { title: 'Export Experience', text: 'DDP and FOB shipments to EU, North America and Japan with full documentation.' }
      ],
      faq: [
        { q: 'What is your minimum order quantity?', a: 'Prototype orders start at 10 pcs; mass production MOQ is 50 pcs per part number.' },
        { q: 'Can you sign an NDA before sharing drawings?', a: 'Yes. We sign mutual NDAs and segregate customer tooling and CAD data.' },
        { q: 'How fast can I get a quotation?', a: 'Standard 2D/3D packages are quoted within 24 working hours.' }
      ],
      about: 'Three production lines and 120+ engineers serving automotive, medical and automation OEMs across Europe and North America.',
      cta: { title: 'Send Your Drawings for a 24h Quote', desc: 'Include material, tolerance, annual volume and target market.' },
      contact: { email: 'sales@example.com', phone: '+86 755 8888 0000', whatsapp: '+86 755 8888 0000', address: 'Shenzhen, China', responseTime: '24h response' },
      seo: { title: 'Precision CNC Manufacturing & OEM Supplier', description: 'ISO certified CNC machining, sheet metal and OEM assembly for global B2B buyers.', keywords: 'CNC machining, OEM manufacturing, precision parts supplier' }
    }
  },
  {
    id: 'safety-footwear',
    name: '安全防护鞋与 PPE 站',
    industry: '劳保用品 / 安全防护鞋',
    description: '安全鞋标杆模板：认证、防护等级、场景、尺码/MOQ、样品与检测报告转化',
    config: {
      brand: 'SafeStep Industrial', lang: 'en', theme: '#b45309', accent: '#f59e0b',
      tagline: 'Certified Safety Footwear for Industrial Procurement',
      heroBadge: 'EN ISO 20345:2022 S3 · ASTM F2413-18 · ISO 9001',
      heroTitle: 'Certified Safety Shoes Built for Real Job Sites',
      heroSubtitle: 'Steel and composite toe, S1P/S3 waterproof and ESD options. Mixed EU 36–48 sizes from 300 pairs, with third-party test reports.',
      heroPoints: ['200J impact & 15kN compression', 'MOQ 300 pairs / mixed sizes', 'Free samples in 7 days', '24h quotation'],
      heroPrimary: { label: 'Request Quote & Test Reports', href: '#contact' },
      heroSecondary: { label: 'Explore Safety Lines', href: '#products' },
      nav: [
        { label: 'Safety Footwear', href: '#products', items: ['Steel Toe S3', 'Composite Toe S1P', 'ESD & Antistatic', 'Chemical Boot', 'Heat Resistant'] },
        { label: 'Industries', href: '#use-cases', items: ['Construction', 'Oil & Gas', 'Warehousing', 'Electrical'] },
        { label: 'Compliance', href: '#proof', items: ['EN ISO 20345', 'ASTM F2413', 'Lab Reports'] },
        { label: 'Get Quote', href: '#contact' }
      ],
      concerns: [
        { title: 'Certification & Lab Reports', text: 'EN ISO 20345 S1P/S3 and ASTM F2413-18 test reports issued by accredited third-party labs.' },
        { title: 'Protection vs. All-Day Comfort', text: '200J steel or composite toe with breathable lining and anti-fatigue insole for 12-hour shifts.' },
        { title: 'MOQ, Sizes & Lead Time', text: 'Mixed EU 36–48 / US 6–13 from 300 pairs; barcoded cartons and 30-day repeat delivery.' }
      ],
      useCases: [
        { title: 'Construction & Civil Works', text: 'S3 waterproof upper and penetration-resistant midsole against rebar, nails and wet ground.' },
        { title: 'Oil, Gas & Chemical', text: 'Antistatic, oil-resistant outsole with chemical-resistant leather and sealed seams.' },
        { title: 'Warehousing & Logistics', text: 'Lightweight composite toe with SRC slip resistance for 24/7 indoor operations.' },
        { title: 'Electrical & Utilities', text: 'EH-rated non-conductive toe cap and dielectric sole for live-line maintenance.' }
      ],
      products: [
        { name: 'Steel Toe S3 Waterproof Boot', desc: '200J toe cap, steel midsole, SRC slip resistance, full-grain leather.', spec: 'EN ISO 20345 S3', moq: '300 pairs', badge: 'BEST SELLER' },
        { name: 'Composite Toe S1P Trainer', desc: 'Metal-free, 200J composite cap, breathable mesh and anti-fatigue footbed.', spec: 'EN ISO 20345 S1P', moq: '300 pairs', badge: 'LIGHTWEIGHT' },
        { name: 'ESD & Cleanroom Safety Shoe', desc: 'Surface resistance 10⁵–10⁹ Ω, washable upper for electronics plants.', spec: 'EN IEC 61340-5-1', moq: '500 pairs', badge: 'ESD' }
      ],
      stats: [{ value: '200,000', label: 'Pairs / Month' }, { value: '60+', label: 'Countries' }, { value: '18 yrs', label: 'PPE Factory' }, { value: '7 days', label: 'Samples' }],
      certs: ['EN ISO 20345:2022', 'ASTM F2413-18', 'CE', 'ISO 9001:2015', 'SRC'],
      proof: [
        { title: 'Batch Traceability', text: 'Every carton carries a batch code linked to impact, compression and slip test records.' },
        { title: 'OEM / Private Label', text: 'Custom logo embossing, outsole mold, carton design and GS1 barcodes for distributors.' }
      ],
      faq: [
        { q: 'Can I mix sizes and colors in one order?', a: 'Yes. MOQ 300 pairs can be split across EU 36–48 in standard colors.' },
        { q: 'Do you provide EN ISO 20345 and ASTM reports?', a: 'Accredited lab reports are supplied with the quotation and can be updated per batch.' },
        { q: 'How long for OEM samples with our logo?', a: '7 working days for logo samples; 30–45 days for a new outsole tooling.' }
      ],
      about: 'Dedicated PPE footwear factory with in-house impact, compression and slip testing, supplying distributors and industrial groups in 60+ countries.',
      cta: { title: 'Get Catalog, Size Chart & Test Reports', desc: 'Tell us your protection standard, market and annual volume for a targeted quotation.' },
      contact: { email: 'ppe@example.com', phone: '+86 755 6666 0000', whatsapp: '+86 755 6666 0000', address: 'Shenzhen, China', responseTime: '24h response' },
      seo: { title: 'EN ISO 20345 S3 Safety Shoes Manufacturer | OEM PPE Footwear', description: 'Certified steel and composite toe safety footwear for industrial distributors. Mixed sizes, test reports and OEM branding.', keywords: 'EN ISO 20345 S3 safety shoes, ASTM F2413 work boots, OEM safety footwear supplier' }
    }
  },
  {
    id: 'saas',
    name: '企业服务 SaaS 站',
    industry: 'B2B SaaS / 软件服务',
    description: '企业软件：安全合规、集成能力、SLA、试用与 Demo 转化',
    config: {
      brand: 'CloudBridge', lang: 'en', theme: '#4f46e5', accent: '#06b6d4',
      tagline: 'Operational Intelligence for Growing Enterprises',
      heroBadge: 'SOC 2 TYPE II · 99.99% SLA · SSO / SAML',
      heroTitle: 'Connect Systems. Automate Decisions.',
      heroSubtitle: 'Unify ERP, CRM and supply chain data with 200+ connectors, sub-second analytics and dedicated VPC deployment.',
      heroPoints: ['SOC 2 Type II audited', 'Deploy in days, not quarters', '99.99% uptime SLA'],
      heroPrimary: { label: 'Book a Live Demo', href: '#contact' },
      heroSecondary: { label: 'Explore Modules', href: '#products' },
      nav: [
        { label: 'Platform', href: '#products', items: ['Workflow Orchestration', 'Real-time Analytics', 'Integration Hub'] },
        { label: 'Solutions', href: '#use-cases', items: ['ERP Sync', 'Supply Chain', 'Finance Ops'] },
        { label: 'Security', href: '#proof', items: ['SOC 2', 'Dedicated VPC'] },
        { label: 'Book Demo', href: '#contact' }
      ],
      concerns: [
        { title: 'Data Security & Compliance', text: 'SOC 2 Type II, SSO/SAML/SCIM, audit logs and EU data residency options.' },
        { title: 'Legacy System Integration', text: 'REST, GraphQL, webhooks and EDI bridge to SAP, Oracle, Salesforce and legacy ERPs.' },
        { title: 'Implementation Risk', text: 'Pre-built templates go live in days with a named solutions engineer.' }
      ],
      useCases: [
        { title: 'ERP & CRM Synchronization', text: 'Eliminate duplicate entry and keep orders, inventory and accounts aligned.' },
        { title: 'Supply Chain Visibility', text: 'Real-time exception alerts across suppliers, warehouses and carriers.' },
        { title: 'Finance Operations', text: 'Automated reconciliation and approval workflows with full audit trail.' }
      ],
      products: [
        { name: 'Workflow Orchestration', desc: 'Visual builder with 200+ enterprise connectors and version control.', spec: 'SOC 2 Type II', moq: 'Annual license', badge: 'CORE' },
        { name: 'Real-time Analytics', desc: 'Sub-second dashboards across every business unit and region.', spec: '99.99% SLA' },
        { name: 'API & Integration Hub', desc: 'REST, GraphQL, webhooks and legacy EDI bridge with OpenAPI 3.1.', spec: '200+ connectors' }
      ],
      stats: [{ value: '600+', label: 'Clients' }, { value: '99.99%', label: 'Uptime' }, { value: '200+', label: 'Connectors' }, { value: '< 30 min', label: 'First Value' }],
      certs: ['SOC 2 Type II', 'ISO 27001', 'GDPR Ready', 'SSO / SAML'],
      proof: [
        { title: 'Enterprise Support', text: '24/7 escalation, named CSM and 99.99% contractual uptime SLA.' },
        { title: 'Deployment Flexibility', text: 'Dedicated VPC or on-premise bridge for regulated data environments.' }
      ],
      faq: [
        { q: 'How long does implementation take?', a: 'Standard ERP/CRM integrations go live in 5–10 business days using pre-built templates.' },
        { q: 'Can you support dedicated VPC hosting?', a: 'Yes. Dedicated VPC and regional data residency are available on Enterprise plans.' },
        { q: 'Do you offer a pilot before full rollout?', a: 'We run a 14-day scoped pilot with success criteria agreed in writing.' }
      ],
      about: 'Built for operations teams that need reliable data flow between ERP, CRM and supply chain systems without brittle custom scripts.',
      cta: { title: 'See a 30-Minute Technical Demo', desc: 'Bring your integration scope; we map it to connectors live.' },
      contact: { email: 'hello@example.com', phone: '+86 21 5000 0000', whatsapp: '', address: 'Shanghai, China', responseTime: '1 business day' },
      seo: { title: 'Enterprise Workflow Automation & Integration Platform', description: 'Unify ERP, CRM and operations with a SOC 2 certified automation platform.', keywords: 'enterprise integration, workflow automation, B2B SaaS' }
    }
  },
  {
    id: 'supply',
    name: '供应链批发采购站',
    industry: '跨境批发 / 大宗采购',
    description: '批发采购：验厂、QC、拼柜、到岸成本与批量报价转化',
    config: {
      brand: 'GlobalSource', lang: 'en', theme: '#0f766e', accent: '#f59e0b',
      tagline: 'Direct Factory Sourcing, Verified & Consolidated',
      heroBadge: '2,400+ AUDITED FACTORIES · 100% QC INSPECTION',
      heroTitle: 'Source Smarter. Ship Faster.',
      heroSubtitle: 'Verified factories, consolidated FCL/LCL loads and transparent landed cost for wholesale and private-label buyers.',
      heroPoints: ['On-site factory audit', 'Third-party QC inspection', 'LCL / FCL consolidation', 'LC & T/T accepted'],
      heroPrimary: { label: 'Get Landed-Cost Quote', href: '#contact' },
      heroSecondary: { label: 'Browse Categories', href: '#products' },
      nav: [
        { label: 'Categories', href: '#products', items: ['Electronics', 'Home & Living', 'Industrial Supplies'] },
        { label: 'Sourcing Process', href: '#use-cases', items: ['Factory Audit', 'QC & Inspection', 'Consolidation'] },
        { label: 'Assurance', href: '#proof', items: ['Verified Factories', 'Trade Terms'] },
        { label: 'Get Quote', href: '#contact' }
      ],
      concerns: [
        { title: 'Supplier Reliability', text: 'Every factory passes an on-site capacity, license and export record audit before listing.' },
        { title: 'Quality Consistency', text: 'Pre-shipment AQL inspection with photo reports and sealed samples.' },
        { title: 'Hidden Freight Costs', text: 'Itemized FOB / CIF / DDP landed-cost sheets before you commit.' }
      ],
      useCases: [
        { title: 'Retail & Private Label', text: 'Custom packaging, barcode labeling and seasonal assortment planning.' },
        { title: 'Distributors & Wholesalers', text: 'Contract pricing and mixed-SKU container consolidation from multiple plants.' },
        { title: 'Project Procurement', text: 'Spec-matching, sample approval and milestone inspection for bulk orders.' }
      ],
      products: [
        { name: 'Consumer Electronics', desc: 'CE / FCC / RoHS certified, private label and retail packaging ready.', spec: 'MOQ 500 units', moq: 'Mixed SKU', badge: 'AUDITED' },
        { name: 'Home & Living', desc: 'Furniture, kitchenware and seasonal collections with OEM/ODM support.', spec: 'OEM / ODM', moq: '1×20ft' },
        { name: 'Industrial Supplies', desc: 'PPE, hand tools and packaging at contract pricing for resellers.', spec: 'Bulk container', moq: 'Mixed SKU' }
      ],
      stats: [{ value: '2,400+', label: 'Factories' }, { value: '68', label: 'Ports' }, { value: '15 days', label: 'Dispatch' }, { value: '100%', label: 'QC Check' }],
      certs: ['ISO 9001 Supply Chain', 'AQL 2.5 Inspection', 'CE / FCC', 'LC Accepted'],
      proof: [
        { title: 'Audit & Inspection Reports', text: 'Factory audit checklists and pre-shipment photo reports shared before balance payment.' },
        { title: 'Export Documentation', text: 'Commercial invoice, packing list, CO, Form E and customs clearance handled end to end.' }
      ],
      faq: [
        { q: 'Can you consolidate goods from different suppliers?', a: 'Yes. We combine multiple factory shipments into one FCL or LCL at our Shenzhen and Guangzhou hubs.' },
        { q: 'What payment terms do you support?', a: 'T/T, L/C at sight and trade assurance, with milestone-based inspection.' },
        { q: 'Do you provide samples before bulk orders?', a: 'Yes. Samples are sourced, checked and dispatched within 5–7 working days.' }
      ],
      about: 'Sourcing teams in Shenzhen, Yiwu and Guangzhou handle supplier vetting, quality control and export documentation end to end.',
      cta: { title: 'Send Your SKU List for a Sourcing Plan', desc: 'Include target quantity, destination port and certification requirements.' },
      contact: { email: 'trade@example.com', phone: '+86 20 6000 0000', whatsapp: '+86 20 6000 0000', address: 'Guangzhou, China', responseTime: '24h response' },
      seo: { title: 'Verified Wholesale Supplier & Sourcing Agent', description: 'Direct factory sourcing with QC inspection and consolidated global shipping.', keywords: 'wholesale supplier, sourcing agent, bulk import China' }
    }
  },
  {
    id: 'logistics',
    name: '跨境物流服务站',
    industry: '国际物流 / 货代',
    description: '货代与海外仓：航线时效、清关、追踪 API 与门到门报价转化',
    config: {
      brand: 'TransPac Logistics', lang: 'en', theme: '#1e3a8a', accent: '#f97316',
      tagline: 'Reliable Freight & Fulfillment Across Continents',
      heroBadge: '90+ GLOBAL PORTS · 18 OVERSEAS WAREHOUSES',
      heroTitle: 'Move Cargo Without Friction.',
      heroSubtitle: 'Ocean, air and rail freight with in-house customs brokerage, bonded warehousing and door-to-door tracking for B2B shippers.',
      heroPoints: ['Weekly fixed sailings', 'Real-time tracking API', 'In-house customs brokers', 'Cargo insurance'],
      heroPrimary: { label: 'Get Freight Rate', href: '#contact' },
      heroSecondary: { label: 'View Services', href: '#products' },
      nav: [
        { label: 'Services', href: '#products', items: ['Ocean FCL / LCL', 'Air & Express', 'Overseas Warehousing'] },
        { label: 'Trade Lanes', href: '#use-cases', items: ['North America', 'Europe', 'Southeast Asia'] },
        { label: 'Compliance', href: '#proof', items: ['Customs Brokerage', 'Cargo Insurance'] },
        { label: 'Get Rate', href: '#contact' }
      ],
      concerns: [
        { title: 'Schedule Reliability', text: 'Fixed weekly cut-offs and 99.5% on-schedule departure with alternate carrier options.' },
        { title: 'Customs & Duty Risk', text: 'Licensed in-house brokers review HS codes and documents before arrival.' },
        { title: 'End-to-End Visibility', text: ' milestone tracking from factory pickup to final delivery via API or portal.' }
      ],
      useCases: [
        { title: 'B2B Distributor Replenishment', text: 'Consolidated FCL with bonded storage and scheduled regional release.' },
        { title: 'E-Commerce Fulfillment', text: 'Pick, pack and last-mile B2B/B2C distribution from US, EU and SEA warehouses.' },
        { title: 'Time-Critical Spare Parts', text: 'Priority air freight with customs pre-clearance and 3–7 day door-to-door delivery.' }
      ],
      products: [
        { name: 'Ocean FCL / LCL', desc: 'Weekly sailings to 90+ ports with DDP, DAP and FOB terms.', spec: '3–5/week', moq: '1 CBM', badge: 'CORE' },
        { name: 'Air & Express', desc: 'Priority space for time-critical shipments with pre-clearance.', spec: '3–7 days', moq: '45 kg' },
        { name: 'Overseas Warehousing', desc: 'Pick, pack, labeling and last-mile distribution in US / EU / SEA.', spec: '18 hubs', moq: 'Flexible' }
      ],
      stats: [{ value: '90+', label: 'Ports' }, { value: '18', label: 'Warehouses' }, { value: '99.5%', label: 'On-schedule' }, { value: '24/7', label: 'Ops Desk' }],
      certs: ['FIATA Member', 'IATA Cargo', ' Licensed Customs', 'Cargo Insurance'],
      proof: [
        { title: 'Licensed Customs Brokerage', text: 'In-house brokers across main destinations reduce demurrage and clearance delays.' },
        { title: 'Owned Overseas Hubs', text: '18 bonded and general warehouses with inventory API and SLA-backed dispatch.' }
      ],
      faq: [
        { q: 'What information do you need for a rate?', a: 'Origin, destination, cargo volume/weight, commodity and Incoterm are enough for a same-day quote.' },
        { q: 'Do you handle DDP door-to-door?', a: 'Yes. We manage pickup, export, ocean/air, destination customs, duty and final delivery.' },
        { q: 'Is cargo insurance available?', a: 'All-risk cargo insurance can be included with every booking.' }
      ],
      about: 'With owned overseas warehouses and licensed customs brokers, we keep your supply chain visible from factory gate to final delivery.',
      cta: { title: 'Get a Same-Day Freight Quote', desc: 'Share route, cargo details and target delivery window.' },
      contact: { email: 'ops@example.com', phone: '+86 21 8000 0000', whatsapp: '+86 21 8000 0000', address: 'Ningbo, China', responseTime: 'Same-day quote' },
      seo: { title: 'International Freight Forwarder & Overseas Warehousing', description: 'Sea, air and rail freight with customs clearance and B2B fulfillment.', keywords: 'freight forwarder, ocean freight, overseas warehouse' }
    }
  },
  {
    id: 'industrial-equipment',
    name: '工业装备与生产线站',
    industry: '机械设备 / 产线集成',
    description: '设备制造商：产能参数、安装调试、备件与售后保障转化',
    config: {
      brand: 'ForgeLine Machinery', lang: 'en', theme: '#9f1239', accent: '#f97316',
      tagline: 'Turnkey Production Lines for Industrial Manufacturers',
      heroBadge: 'CE COMPLIANT · 120+ LINES INSTALLED · GLOBAL COMMISSIONING',
      heroTitle: 'Production Lines That Run On Day One.',
      heroSubtitle: 'Turnkey forming, welding and packaging lines with on-site commissioning, operator training and 24/7 spare-parts support.',
      heroPoints: ['CE / ISO 12100 compliant', 'On-site installation & training', '24/7 spare-parts supply', '1-year warranty'],
      heroPrimary: { label: 'Request Line Proposal', href: '#contact' },
      heroSecondary: { label: 'See Equipment', href: '#products' },
      nav: [
        { label: 'Equipment', href: '#products', items: ['Forming Lines', 'Welding Cells', 'Packaging Lines'] },
        { label: 'Industries', href: '#use-cases', items: ['Metalworking', 'Food Processing', 'Building Products'] },
        { label: 'Support', href: '#proof', items: ['Commissioning', 'Spare Parts'] },
        { label: 'Get Proposal', href: '#contact' }
      ],
      concerns: [
        { title: 'Throughput & Uptime', text: 'Line OEE guaranteed in writing after commissioning, with documented cycle-time tests.' },
        { title: 'Installation & Training', text: 'Engineers on site for assembly, FAT/SAT acceptance and operator certification.' },
        { title: 'Spare Parts & Service', text: 'Critical wear parts stocked for 10 years; remote diagnostics plus 24/7 support.' }
      ],
      useCases: [
        { title: 'Metal Forming Plants', text: 'Automated roll-forming and stamping cells with inline inspection.' },
        { title: 'Food & Beverage Lines', text: 'Stainless steel washdown-ready conveyors, filling and case packing.' },
        { title: 'Building Material Production', text: 'Continuous lines for panels, profiles and insulated doors.' }
      ],
      products: [
        { name: 'Automated Roll-Forming Line', desc: 'PLC-controlled profile forming with servo cut-to-length.', spec: '60 m/min', moq: '1 line', badge: 'CE' },
        { name: 'Robotic Welding Cell', desc: 'Multi-axis cells with seam tracking and fume extraction.', spec: '±0.2 mm', moq: '1 cell' },
        { name: 'End-of-Line Packaging', desc: 'Case erecting, palletizing and stretch wrapping integration.', spec: '20 cases/min', moq: '1 line' }
      ],
      stats: [{ value: '120+', label: 'Lines Installed' }, { value: '28', label: 'Countries' }, { value: '15 yrs', label: 'Engineering' }, { value: '24/7', label: 'Support' }],
      certs: ['CE', 'ISO 9001:2015', 'ISO 12100', 'UL Options'],
      proof: [
        { title: 'FAT & SAT Acceptance', text: 'Factory acceptance test before shipment and site acceptance test before final payment.' },
        { title: 'Localized Documentation', text: 'Manuals, PLC source and electrical drawings supplied in English, Spanish or German.' }
      ],
      faq: [
        { q: 'Do you provide on-site installation?', a: 'Yes. Certified engineers handle installation, FAT/SAT, training and trial production.' },
        { q: 'Can the line be customized to our floor plan?', a: 'Every line is engineered to your layout, utility specs and target output.' },
        { q: 'How fast are spare parts shipped?', a: 'Stocked wear parts ship within 48 hours via express courier.' }
      ],
      about: 'In-house mechanical, electrical and PLC engineering team delivering turnkey lines with documented acceptance criteria.',
      cta: { title: 'Get a Line Layout & Budgetary Quote', desc: 'Share product drawings, target output and available floor space.' },
      contact: { email: 'machinery@example.com', phone: '+86 574 8888 0000', whatsapp: '+86 574 8888 0000', address: 'Ningbo, China', responseTime: '48h engineering reply' },
      seo: { title: 'Turnkey Industrial Production Lines & Machinery Manufacturer', description: 'CE-certified forming, welding and packaging lines with global commissioning and spare parts.', keywords: 'production line manufacturer, industrial machinery OEM, turnkey automation' }
    }
  },
  {
    id: 'packaging',
    name: '定制包装与印刷站',
    industry: '包装印刷 / 定制包材',
    description: '包装供应商：打样、食品级认证、MOQ、设计打样与批量报价转化',
    config: {
      brand: 'PackCraft B2B', lang: 'en', theme: '#3f6212', accent: '#84cc16',
      tagline: 'Custom Packaging Engineered for Shelf Impact',
      heroBadge: 'FSC® · BRCGS · FDA FOOD-CONTACT · 7-DAY PROOF',
      heroTitle: 'Packaging That Protects and Sells.',
      heroSubtitle: 'Custom boxes, flexible film and labels with food-grade compliance, 7-day digital proofs and low-volume offset runs.',
      heroPoints: ['7-day physical proof', 'FSC & BRCGS certified', 'Low MOQ from 1,000 pcs', 'Free structural design'],
      heroPrimary: { label: 'Get Packaging Quote', href: '#contact' },
      heroSecondary: { label: 'View Formats', href: '#products' },
      nav: [
        { label: 'Formats', href: '#products', items: ['Rigid Boxes', 'Flexible Film', 'Labels & Sleeves'] },
        { label: 'Applications', href: '#use-cases', items: ['Food & Beverage', 'Cosmetics', 'Electronics'] },
        { label: 'Compliance', href: '#proof', items: ['Food Grade', 'Sustainability'] },
        { label: 'Get Quote', href: '#contact' }
      ],
      concerns: [
        { title: 'Food & Regulatory Compliance', text: 'BRCGS, FSC and FDA/EU food-contact migration test reports by material.' },
        { title: 'Color Accuracy', text: 'Digital proof plus Pantone-matched press check before the full run.' },
        { title: 'MOQ & Lead Time', text: 'Digital printing from 1,000 pcs; 10–15 days for standard bulk orders.' }
      ],
      useCases: [
        { title: 'Food & Beverage', text: 'Barrier films, grease-resistant cartons and tamper-evident seals.' },
        { title: 'Cosmetics & Personal Care', text: 'Rigid gift boxes, embossing, soft-touch lamination and foil stamping.' },
        { title: 'Electronics & Industrial', text: 'ESD bags, corrugated inserts and drop-tested protective cartons.' }
      ],
      products: [
        { name: 'Custom Rigid & Folding Boxes', desc: 'Structure design, foil, embossing and magnetic closures.', spec: 'FSC board', moq: '1,000 pcs', badge: 'CUSTOM' },
        { name: 'Flexible Packaging Film', desc: 'Multi-layer barrier, stand-up pouches and roll stock.', spec: 'FDA / EU', moq: '5,000 pcs' },
        { name: 'Labels & Shrink Sleeves', desc: 'Waterproof, tamper-evident and variable barcode printing.', spec: 'CMYK + Pantone', moq: '2,000 pcs' }
      ],
      stats: [{ value: '7 days', label: 'Proof' }, { value: '1,000', label: 'Min Order' }, { value: 'BRCGS', label: 'Certified' }, { value: '30+', label: 'Markets' }],
      certs: ['FSC®', 'BRCGS Packaging', 'FDA 21 CFR', 'ISO 9001'],
      proof: [
        { title: 'In-House Prepress & Lab', text: 'Color proofing, barcode verification and migration testing before production.' },
        { title: 'Sustainable Materials', text: 'Recyclable mono-material films, soy inks and FSC-certified paperboard.' }
      ],
      faq: [
        { q: 'Can you help with artwork and structure?', a: 'Yes. Our packaging engineers provide free die-line and structural layout suggestions.' },
        { q: 'What is the minimum order?', a: 'Digital printing starts at 1,000 pcs; offset and film runs start at 5,000 pcs.' },
        { q: 'Do you ship finished goods worldwide?', a: 'Yes, with export carton labeling and consolidated shipping.' }
      ],
      about: 'End-to-end packaging partner from structural design and prepress to certified production and global delivery.',
      cta: { title: 'Send Dimensions & Artwork for a Quote', desc: 'We return a die-line, material suggestion and price within 24 hours.' },
      contact: { email: 'pack@example.com', phone: '+86 755 5555 0000', whatsapp: '+86 755 5555 0000', address: 'Dongguan, China', responseTime: '24h quote' },
      seo: { title: 'Custom Packaging & Printing Manufacturer | FSC BRCGS', description: 'Custom boxes, flexible film and labels with food-grade certification and 7-day proofs.', keywords: 'custom packaging manufacturer, BRCGS packaging, private label boxes' }
    }
  },
  {
    id: 'medical-supplies',
    name: '医疗器械与耗材站',
    industry: '医疗器械 / 医用耗材',
    description: '医疗耗材：ISO 13485、注册证、灭菌与医院/经销采购转化',
    config: {
      brand: 'MedCare Supply', lang: 'en', theme: '#0369a1', accent: '#38bdf8',
      tagline: 'Certified Medical Consumables for Distributors & Hospitals',
      heroBadge: 'ISO 13485 · CE MDR · FDA 510(k) · STERILE EO',
      heroTitle: 'Medical Supplies With Traceable Quality.',
      heroSubtitle: 'Sterile and non-sterile consumables manufactured under ISO 13485, with complete lot traceability and regulatory documentation.',
      heroPoints: ['ISO 13485 QMS', 'CE MDR & FDA listed', 'Sterile EO / Gamma', 'Lot-level traceability'],
      heroPrimary: { label: 'Request Catalog & Docs', href: '#contact' },
      heroSecondary: { label: 'View Product Lines', href: '#products' },
      nav: [
        { label: 'Products', href: '#products', items: ['Infusion & Syringe', 'Wound Care', 'Diagnostics', 'PPE'] },
        { label: 'Departments', href: '#use-cases', items: ['Hospitals', 'Clinics', 'Distributors'] },
        { label: 'Regulatory', href: '#proof', items: ['ISO 13485', 'CE / FDA'] },
        { label: 'Get Quote', href: '#contact' }
      ],
      concerns: [
        { title: 'Regulatory Documentation', text: 'ISO 13485 certificate, CE MDR declarations, FDA listings and IFUs supplied per SKU.' },
        { title: 'Sterility & Biocompatibility', text: 'Validated EO/Gamma sterilization with batch-specific sterility and biocompatibility reports.' },
        { title: 'Supply Continuity', text: 'Dedicated production lines and safety stock for hospital tender and distributor programs.' }
      ],
      useCases: [
        { title: 'Hospital Procurement', text: 'Tender-ready documentation, UDI labeling and scheduled delivery to central stores.' },
        { title: 'Medical Distributors', text: 'Private label, multilingual IFUs and regulatory support for local registration.' },
        { title: 'Clinics & Labs', text: 'Consolidated consumables with lot tracking and shelf-life guarantee.' }
      ],
      products: [
        { name: 'Sterile Syringes & Infusion Sets', desc: 'Luer-lock, ISO 7886 compliant, EO sterilized, UDI labeled.', spec: 'ISO 7886-1', moq: '100,000 pcs', badge: 'CE MDR' },
        { name: 'Wound Care & Dressings', desc: 'Non-woven, hydrocolloid and transparent film dressings.', spec: 'Sterile', moq: '50,000 pcs' },
        { name: 'Diagnostic & Lab Consumables', desc: 'Specimen containers, swabs and pipette tips in cleanroom packs.', spec: 'DNase/RNase free', moq: '20,000 pcs' }
      ],
      stats: [{ value: 'ISO 13485', label: 'QMS' }, { value: '45+', label: 'Markets' }, { value: '100%', label: 'Lot Trace' }, { value: '20 yrs', label: 'Manufacturing' }],
      certs: ['ISO 13485:2016', 'CE MDR', 'FDA 510(k)', 'ISO 11135 EO'],
      proof: [
        { title: 'Cleanroom Production', text: 'Class 100,000 cleanrooms with environmental monitoring and validated sterilization.' },
        { title: 'Regulatory Support', text: 'Technical files, UDI labeling and distributor registration templates provided.' }
      ],
      faq: [
        { q: 'Do you provide regulatory documents for import?', a: 'Yes. ISO 13485, CE MDR DoC, FDA listing, sterilization and IFU packs are available per SKU.' },
        { q: 'Can you produce under our brand?', a: 'OEM/private label is supported with compliant labeling and multilingual IFUs.' },
        { q: 'What is the minimum order quantity?', a: 'MOQ varies by SKU, typically 20,000–100,000 pcs; mixed containers can be arranged.' }
      ],
      about: 'Dedicated medical consumables manufacturer with cleanroom production, validated sterilization and full lot traceability.',
      cta: { title: 'Request Catalog & Regulatory Pack', desc: 'Specify SKU, destination market and estimated annual volume.' },
      contact: { email: 'med@example.com', phone: '+86 21 6666 0000', whatsapp: '', address: 'Suzhou, China', responseTime: '24h response' },
      seo: { title: 'ISO 13485 Medical Consumables Manufacturer | CE MDR OEM', description: 'Sterile syringes, wound care and diagnostic consumables with full regulatory documentation.', keywords: 'ISO 13485 manufacturer, medical consumables OEM, CE MDR supplier' }
    }
  },
  {
    id: 'electronics',
    name: '电子元器件与 PCBA 站',
    industry: '电子制造 / 元器件与 PCBA',
    description: '电子制造：IPC 标准、SMT 产能、BOM 配套与打样转量产转化',
    config: {
      brand: 'CircuitLink', lang: 'en', theme: '#4338ca', accent: '#ec4899',
      tagline: 'Components & PCBA Manufacturing for OEMs',
      heroBadge: 'IPC-A-610 CLASS 2/3 · IATF 16949 · RoHS / REACH',
      heroTitle: 'From BOM to Working Board, On Schedule.',
      heroSubtitle: 'Component sourcing, 72h PCB prototyping and SMT/through-hole assembly with AOI, X-ray and functional testing.',
      heroPoints: ['72h prototype PCB', 'AOI & X-ray inspection', 'BOM sourcing & substitution', 'RoHS / REACH compliant'],
      heroPrimary: { label: 'Upload BOM for Quote', href: '#contact' },
      heroSecondary: { label: 'Explore Capabilities', href: '#products' },
      nav: [
        { label: 'Capabilities', href: '#products', items: ['PCB Fabrication', 'SMT Assembly', 'Component Sourcing'] },
        { label: 'Applications', href: '#use-cases', items: ['Industrial Control', 'Automotive', 'IoT Devices'] },
        { label: 'Quality', href: '#proof', items: ['IPC-A-610', 'Test & Trace'] },
        { label: 'Get Quote', href: '#contact' }
      ],
      concerns: [
        { title: 'Component Authenticity', text: 'Authorized franchise and traced distributors only; incoming inspection with CoC records.' },
        { title: 'Assembly Quality', text: 'AOI, X-ray, ICT and functional test per IPC-A-610 Class 2/3 with board-level traceability.' },
        { title: 'Prototype to Volume', text: '72h prototype turnaround and seamless scale-up to 200,000 boards/month.' }
      ],
      useCases: [
        { title: 'Industrial Controllers', text: 'Multilayer boards with conformal coating and long-life component support.' },
        { title: 'Automotive Electronics', text: 'IATF 16949 processes, PPAP documentation and zero-defect delivery.' },
        { title: 'IoT & Connected Devices', text: 'RF boards, module integration, firmware flashing and final box build.' }
      ],
      products: [
        { name: 'Multilayer PCB Fabrication', desc: '1–20 layers, HDI, impedance control and quick-turn prototypes.', spec: '72h prototype', moq: '5 pcs', badge: 'QUICK TURN' },
        { name: 'SMT & THT PCBA', desc: 'High-speed SMT lines, AOI, X-ray and selective soldering.', spec: 'IPC-A-610', moq: '50 pcs' },
        { name: 'BOM Sourcing & Box Build', desc: 'Component procurement, alternative part vetting and enclosure assembly.', spec: 'RoHS / REACH', moq: '100 sets' }
      ],
      stats: [{ value: '72h', label: 'Prototype' }, { value: '200k', label: 'Boards / Month' }, { value: 'IPC-A-610', label: 'Standard' }, { value: '20+', label: 'Years' }],
      certs: ['IATF 16949', 'ISO 9001', 'IPC-A-610 Class 3', 'RoHS / REACH'],
      proof: [
        { title: 'Traceable Assembly', text: 'Barcode-linked material lot, operator and test record for every production panel.' },
        { title: 'Engineering Review', text: 'Free DFM/DFT check before tooling to cut revision cycles and cost.' }
      ],
      faq: [
        { q: 'What files do you need for a PCBA quote?', a: 'Gerber/ODB++, BOM, pick-and-place file and target quantity are sufficient.' },
        { q: 'Can you source components for us?', a: 'Yes. We source through authorized channels and flag long-lead or obsolete parts.' },
        { q: 'Do you support prototype and mass production?', a: 'Yes, from 5 prototype boards to 200,000 units per month with consistent process control.' }
      ],
      about: 'Integrated PCB and PCBA manufacturer with in-house engineering review, traceable material sourcing and full test coverage.',
      cta: { title: 'Send Gerber & BOM for a DFM Review', desc: 'Receive a component check, lead time and itemized quotation within 24 hours.' },
      contact: { email: 'pcba@example.com', phone: '+86 755 7777 0000', whatsapp: '+86 755 7777 0000', address: 'Shenzhen, China', responseTime: '24h quotation' },
      seo: { title: 'PCB & PCBA Manufacturer | 72h Prototype, IPC-A-610', description: 'Quick-turn PCB, SMT assembly and BOM sourcing with AOI, X-ray and full traceability.', keywords: 'PCBA manufacturer, quick turn PCB, SMT assembly OEM' }
    }
  },
  {
    id: 'building-materials',
    name: '建材五金与门窗站',
    industry: '建材 / 门窗与五金',
    description: '建材出口：性能标准、项目案例、方案报价与工程采购转化',
    config: {
      brand: 'BuildStone', lang: 'en', theme: '#57534e', accent: '#d97706',
      tagline: 'Architectural Hardware & Door Systems for Projects',
      heroBadge: 'CE / EN 14351-1 · AAMA · 15-YEAR WARRANTY',
      heroTitle: 'Building Systems Specified to Last.',
      heroSubtitle: 'Aluminum windows, doors and architectural hardware tested to EN/AAMA standards, with project drawings and container loads worldwide.',
      heroPoints: ['EN 14351-1 & AAMA tested', 'Project drawing support', '15-year warranty', 'Container-load pricing'],
      heroPrimary: { label: 'Request Project Quote', href: '#contact' },
      heroSecondary: { label: 'View Systems', href: '#products' },
      nav: [
        { label: 'Systems', href: '#products', items: ['Aluminum Windows', 'Entrance Doors', 'Architectural Hardware'] },
        { label: 'Projects', href: '#use-cases', items: ['Commercial', 'Residential', 'Hospitality'] },
        { label: 'Performance', href: '#proof', items: ['Test Reports', 'Warranty'] },
        { label: 'Get Quote', href: '#contact' }
      ],
      concerns: [
        { title: 'Performance & Code Compliance', text: 'Third-party reports for U-value, air/water tightness, wind load and acoustic ratings.' },
        { title: 'Project Drawing Coordination', text: 'Shop drawings, CFD calculations and finish samples aligned with architect specs.' },
        { title: 'Delivery & Damage Control', text: 'Export-grade crating, glass/frame protection and container optimization.' }
      ],
      useCases: [
        { title: 'Commercial Facades', text: 'Curtain wall and aluminum window systems for offices and retail complexes.' },
        { title: 'Residential Developments', text: 'Thermal-break windows and entrance doors with low-maintenance finishes.' },
        { title: 'Hospitality & Villas', text: 'Acoustic sliding doors, custom hardware and architectural color matching.' }
      ],
      products: [
        { name: 'Thermal-Break Aluminum Windows', desc: 'Double/triple glazed, EPDM sealing and powder-coated finishes.', spec: 'EN 14351-1', moq: '50 m²', badge: 'PROJECT' },
        { name: 'Commercial Entrance Doors', desc: 'Heavy-duty hinged and sliding systems with panic hardware options.', spec: 'AAMA / CE', moq: '20 sets' },
        { name: 'Architectural Hardware', desc: 'Locks, handles, hinges and access control for B2B project supply.', spec: 'EN 1906', moq: '500 pcs' }
      ],
      stats: [{ value: '15 yrs', label: 'Warranty' }, { value: '40+', label: 'Countries' }, { value: '350+', label: 'Projects' }, { value: 'EN / AAMA', label: 'Tested' }],
      certs: ['CE EN 14351-1', 'AAMA', 'ISO 9001', 'EN 1906'],
      proof: [
        { title: 'Project Reference List', text: 'Completed commercial and residential projects with specification and test data on request.' },
        { title: 'In-House Testing Lab', text: 'Air, water, wind-load and thermal performance checks before shipment.' }
      ],
      faq: [
        { q: 'Can you produce to our architect specifications?', a: 'Yes. Send elevations, schedule and performance targets; we provide shop drawings and samples.' },
        { q: 'What is the typical project lead time?', a: '40–55 days after drawing and finish approval, depending on system and volume.' },
        { q: 'Do you provide installation guidance?', a: 'We supply installation manuals, videos and optional on-site technical supervision.' }
      ],
      about: 'Manufacturing and exporting complete window, door and hardware systems for contractors, developers and building-material distributors.',
      cta: { title: 'Send Your Window / Door Schedule', desc: 'We return system recommendations, shop drawings and a project quotation.' },
      contact: { email: 'build@example.com', phone: '+86 757 8888 0000', whatsapp: '+86 757 8888 0000', address: 'Foshan, China', responseTime: '24h response' },
      seo: { title: 'Aluminum Windows, Doors & Architectural Hardware Manufacturer', description: 'EN/AAMA tested building systems with project drawings, samples and container-load pricing.', keywords: 'aluminum window manufacturer, architectural hardware supplier, project door systems' }
    }
  }
];

module.exports = { BUILTIN_TEMPLATES };
