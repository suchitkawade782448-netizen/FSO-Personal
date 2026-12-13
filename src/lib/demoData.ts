import { addDaysISO, db, todayISO } from './db';
import type { FboShop, InspectionRecord, LegalCaseRecord, SampleRecord } from './types';

export async function loadSampleDemoData(): Promise<void> {
  const existing = await db.shops.filter((s) => Boolean(s.tags?.includes('demo'))).count();
  if (existing > 0) return;

  const today = todayISO();
  const prevMonth = addDaysISO(today, -32);
  const twoMonthsAgo = addDaysISO(today, -64);
  const now = Date.now();

  const shops: FboShop[] = [
    {
      id: 'demo_shop_1',
      shopName: 'Shri Ganesh Dairy & Sweets',
      ownerName: 'Ramesh Patil',
      fssaiNo: '11524001000412',
      phone: '9822011223',
      address: 'Shop 4, Market Road, Haveli',
      wardArea: 'Market Road',
      category: 'Milk & Dairy',
      noticeStatus: 'answers_received',
      lastInspectedDate: addDaysISO(today, -10),
      tags: ['demo'],
      createdAt: now - 4000,
      updatedAt: now,
    },
    {
      id: 'demo_shop_2',
      shopName: 'Sai Bakery & Confectionery',
      ownerName: 'Suresh Kulkarni',
      fssaiNo: '21524002000819',
      phone: '9850033445',
      address: 'Main Chowk, Ward C',
      wardArea: 'Ward C',
      category: 'Sweets / Bakery / Namkeen',
      noticeStatus: 'notice_sent',
      lastInspectedDate: addDaysISO(today, -16),
      tags: ['demo'],
      createdAt: now - 3000,
      updatedAt: now,
    },
    {
      id: 'demo_shop_3',
      shopName: 'Deccan Spice & Masala Mill',
      ownerName: 'Anil Deshmukh',
      fssaiNo: '11523005000109',
      phone: '9765044556',
      address: 'MIDC Plot 12, Industrial Estate',
      wardArea: 'MIDC Zone',
      category: 'General Manufacturing / Packaging',
      noticeStatus: 'closed',
      lastInspectedDate: prevMonth,
      tags: ['demo'],
      createdAt: now - 2000,
      updatedAt: now,
    },
    {
      id: 'demo_shop_4',
      shopName: 'Sahyadri Pure Veg Restaurant',
      ownerName: 'Meena Joshi',
      fssaiNo: '11524003000771',
      phone: '9823077889',
      address: 'Station Road, Ward A',
      wardArea: 'Ward A',
      category: 'Hotel / Restaurant / Catering',
      noticeStatus: 'none',
      lastInspectedDate: addDaysISO(today, -3),
      tags: ['demo'],
      createdAt: now - 1000,
      updatedAt: now,
    },
  ];

  const inspections: InspectionRecord[] = [
    {
      id: 'demo_ins_1',
      shopId: 'demo_shop_1',
      visitType: 'routine',
      visitDate: addDaysISO(today, -10),
      notes: 'Unsatisfactory storage thermometer & open paneer trays observed. Sec 32 draft submitted.',
      defects: ['Uncovered food storage'],
      outcome: 'notice_sec32',
      noticeDaysGiven: 14,
      noticeDueDate: addDaysISO(today, 4),
      answersReceivedDate: addDaysISO(today, -1),
      answersSummary: 'Owner submitted repair photos & pest control bill.',
      reinspectionDueDate: addDaysISO(today, 2),
      createdAt: now - 5000,
      updatedAt: now,
    },
    {
      id: 'demo_ins_2',
      shopId: 'demo_shop_2',
      visitType: 'complaint',
      visitDate: addDaysISO(today, -16),
      notes: 'Expired flavoring essences and dirty baking trays.',
      defects: ['Expired ingredients'],
      outcome: 'notice_sec32',
      noticeDaysGiven: 14,
      noticeDueDate: addDaysISO(today, -2),
      createdAt: now - 4000,
      updatedAt: now,
    },
    {
      id: 'demo_ins_3',
      shopId: 'demo_shop_3',
      visitType: 'routine',
      visitDate: prevMonth,
      notes: 'Hygiene gaps rectified and verified on re-inspection.',
      defects: [],
      outcome: 'notice_sec32',
      noticeDaysGiven: 14,
      noticeDueDate: addDaysISO(prevMonth, 14),
      answersReceivedDate: addDaysISO(prevMonth, 10),
      reinspectionDueDate: addDaysISO(prevMonth, 15),
      reinspectionCompletedDate: addDaysISO(prevMonth, 14),
      reinspectionResult: 'complied',
      createdAt: now - 3000,
      updatedAt: now,
    },
    {
      id: 'demo_ins_4',
      shopId: 'demo_shop_4',
      visitType: 'routine',
      visitDate: addDaysISO(today, -3),
      notes: 'FoSCoRIS routine check completed. Kitchen compliant.',
      defects: [],
      outcome: 'clean',
      createdAt: now - 2000,
      updatedAt: now,
    },
    {
      id: 'demo_ins_5',
      shopId: 'demo_shop_1',
      visitType: 'drive',
      visitDate: twoMonthsAgo,
      notes: 'Milk adulteration special drive inspection.',
      defects: [],
      outcome: 'sample_taken',
      createdAt: now - 1000,
      updatedAt: now,
    },
  ];

  const samples: SampleRecord[] = [
    {
      id: 'demo_smp_1',
      shopId: 'demo_shop_1',
      sampleCode: 'MH-PUN-101',
      sampleType: 'statutory',
      foodItem: 'Loose Paneer',
      quantityText: '1000 g (4 x 250g)',
      retailCostRs: 380,
      sampleDate: today,
      dispatchDueDate: addDaysISO(today, 1),
      labReportDueDate: addDaysISO(today, 14),
      sec77LimitDate: addDaysISO(today, 365),
      status: 'lifted',
      createdAt: now - 3000,
      updatedAt: now,
    },
    {
      id: 'demo_smp_2',
      shopId: 'demo_shop_3',
      sampleCode: 'MH-PUN-089',
      sampleType: 'statutory',
      foodItem: 'Turmeric Powder',
      quantityText: '800 g (4 x 200g)',
      retailCostRs: 240,
      sampleDate: prevMonth,
      dispatchDueDate: addDaysISO(prevMonth, 1),
      dispatchedDate: addDaysISO(prevMonth, 1),
      labReportDueDate: addDaysISO(prevMonth, 14),
      labReportDate: addDaysISO(prevMonth, 12),
      sec77LimitDate: addDaysISO(prevMonth, 365),
      status: 'safe',
      createdAt: now - 2000,
      updatedAt: now,
    },
    {
      id: 'demo_smp_3',
      shopId: 'demo_shop_2',
      sampleCode: 'MH-PUN-074',
      sampleType: 'statutory',
      foodItem: 'Khoya / Mawa',
      quantityText: '1000 g',
      retailCostRs: 420,
      sampleDate: twoMonthsAgo,
      dispatchDueDate: addDaysISO(twoMonthsAgo, 1),
      dispatchedDate: addDaysISO(twoMonthsAgo, 1),
      labReportDueDate: addDaysISO(twoMonthsAgo, 14),
      labReportDate: addDaysISO(twoMonthsAgo, 13),
      rflAppealDueDate: addDaysISO(twoMonthsAgo, 43),
      sec77LimitDate: addDaysISO(today, 45),
      status: 'substandard',
      createdAt: now - 1000,
      updatedAt: now,
    },
  ];

  const cases: LegalCaseRecord[] = [
    {
      id: 'demo_case_1',
      shopId: 'demo_shop_2',
      sampleId: 'demo_smp_3',
      caseType: 'ao_sec68',
      caseNumber: 'AO/PUN/2026/041',
      nextHearingDate: addDaysISO(today, 4),
      sec77LimitDate: addDaysISO(today, 45),
      status: 'hearing',
      notes: 'Substandard Khoya sample — AO hearing scheduled.',
      createdAt: now - 1000,
      updatedAt: now,
    },
  ];

  await db.transaction('rw', [db.shops, db.inspections, db.samples, db.cases], async () => {
    await db.shops.bulkPut(shops);
    await db.inspections.bulkPut(inspections);
    await db.samples.bulkPut(samples);
    await db.cases.bulkPut(cases);
  });
}

export async function clearSampleDemoData(): Promise<void> {
  await db.transaction('rw', [db.shops, db.inspections, db.samples, db.cases], async () => {
    await db.shops.bulkDelete(['demo_shop_1', 'demo_shop_2', 'demo_shop_3', 'demo_shop_4']);
    await db.inspections.bulkDelete(['demo_ins_1', 'demo_ins_2', 'demo_ins_3', 'demo_ins_4', 'demo_ins_5']);
    await db.samples.bulkDelete(['demo_smp_1', 'demo_smp_2', 'demo_smp_3']);
    await db.cases.bulkDelete(['demo_case_1']);
  });
}
