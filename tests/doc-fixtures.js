'use strict';

/** 测试用人工上传资料：模拟用户上传的差异化技术文档，不用于生产环境 */
const docs = require('../server/site-documents');

function seedTechDocuments(siteId, tag = 'TB') {
  docs.upsertDocument(siteId, {
    title: `${tag} Machining Capability Dossier`, category: 'spec', fileName: `${tag}-capability.txt`,
    text: [
      `${tag} machined housings are produced from certified 6061-T6 and 316L stock with controlled grain direction. Roughing and finishing operations are separated so that heat distortion is relieved before the final tolerance of +/-0.02 mm is verified on a temperature controlled CMM. Tooling offsets are logged per shift and retained with the order file.`,
      'Surface finish targets are specified per functional interface rather than applied uniformly across the part. Sealing faces are finished to Ra 1.6 um, threaded bosses are inspected with calibrated go and no-go gauges, and untouched cast surfaces are checked only for visual defects. Buyers who require anodising or passivation should state the coating thickness and post-treatment dimensional inspection requirement on the drawing.',
      'First article inspection covers every new part number and every revised machining setup. Production lots of 50 pcs or more receive in-process sampling at defined intervals, and the inspection report lists the measured deviation for each critical characteristic instead of a simple pass or fail stamp. Nonconforming material is segregated with a deviation tag until engineering disposition is recorded.'
    ].join('\n\n')
  });
  docs.upsertDocument(siteId, {
    title: `${tag} Procurement Guide`, category: 'guide', fileName: `${tag}-guide.txt`,
    text: [
      'A complete RFQ for custom machined components should include the native CAD model, a dimensioned drawing with datum scheme, material grade, annual volume and requested inspection level. Quotation lead time depends on whether dedicated fixtures are needed and on the availability of certified bar stock in the specified alloy.',
      'Prototyping and volume production follow different economics. A single prototype absorbs setup time that is amortised across a repeat order, so buyers comparing quotations should request the tooling charge and the unit price break at 100, 500 and 2,000 pieces. Consolidating similar parts into one release schedule reduces fixture cost without relaxing inspection frequency.',
      'Export documentation lists the harmonised code, net and gross weight, carton dimensions and the heat number of the raw material. Packing lists are generated from the same inspection records used on the shop floor so that receiving teams can match each carton to its dimensional report.'
    ].join('\n\n')
  });
  docs.upsertDocument(siteId, {
    title: `${tag} Quality Procedure`, category: 'certification', fileName: `${tag}-quality.txt`,
    text: [
      'Incoming material verification checks mill certificates against the purchased alloy and heat number before stock enters the machining cell. Hardness readings and spectrographic checks are performed where the application involves pressure containment or fatigue loading, and the results are archived against the purchase order line.',
      'Pressure testing is performed at 16 MPa under ISO 9001:2015 with calibrated gauges and a recorded dwell interval. The test sheet identifies the operator, gauge serial number, batch identifier and the observed reading at the start and end of the hold period. Customers may request a scanned copy together with the shipment documents.',
      'Corrective actions are tracked by deviation number with a root cause statement and a verification step. Recurrence is reviewed at the monthly quality meeting, and any revised work instruction is issued to the production line before the next affected batch is released.'
    ].join('\n\n')
  });
}

module.exports = { seedTechDocuments };
