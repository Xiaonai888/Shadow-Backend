// Read-only release checks. These are source indicators, not production proof.
export const checks = {
  backend: {
    sources: [
      ['PDF grant','src/services/privatePdfDirectDelivery.service.js',[/r2_presigned/,/TTL_SECONDS\s*=\s*120/]],
      ['PDF storage signer','src/services/privatePdfStorage.service.js',[/signPrivatePdfDownloadUrl/]],
      ['PDF controller','src/controllers/authorStoreOfflinePdf.controller.js',[/privatePdfDirectDownloadEnabled/,/createPrivatePdfDownloadGrant/,/req\.query\.delivery\s*===\s*'presigned'/]],
      ['Public API compression','src/routes/publicStories.routes.js',[/compressEpisodeJsonResponse/,/gzipSync/]],
      ['Home and search card views','src/controllers/publicStories.controller.js',[/home_card/,/const searchCardView\s*=/,/searchCardView\s*\?\s*'id,page_name'/]],
      ['Snapshot codec writer and reader','src/services/systemUsagePersistence.service.js',[/packStoredResourceCostAttribution\(\s*payload\.resource_cost_attribution/,/unpackStoredResourceCostAttribution\(\s*payload\.resource_cost_attribution/]],
      ['Attribution window reader','src/services/resourceCostAttributionWindow.service.js',[/unpackStoredResourceCostAttribution\(/]],
      ['Attribution report reader','src/services/resourceCostAttributionReport.service.js',[/unpackStoredResourceCostAttribution\(/]],
      ['Summary opt-in','src/controllers/stories.controller.js',[/req\.query\.view\s*===\s*'summary'/,/\.select\(fields\)/]],
      ['Separate My Stories cache','src/services/myStoriesCache.service.js',[/VIEWS\s*=\s*\['full',\s*'summary'\]/]],
      ['Smart PDF cache','src/services/smartPdfExposure.service.js',[/createCoalescedReadCache/]],
      ['Smart Ad cache','src/services/smartAdRecentHistory.service.js',[/createCoalescedReadCache/]],
      ['Receipt cleanup idle','src/services/adminMediaJobRuntime.service.js',[/idleMs\s*:\s*60000/,/idleMs\s*:\s*5\s*\*\s*60\s*\*\s*1000/]],
      ['Incremental report progress','src/services/resourceCostCompactData.service.js',[/reportDayProgress/,/unpackStoredResourceCostAttribution/]],
    ],
    tests: ['tests/privatePdfDirectDelivery.test.mjs','tests/privatePdfDeliveryCompatibility.test.mjs','tests/resourceCostAttributionStorage.test.mjs','tests/myStoriesSummaryCache.test.mjs','tests/coalescedReadCache.test.mjs','tests/smartExposureCoalescing.test.mjs','tests/resourceCostCollectionProgress.test.mjs'],
    legacy: ['src/controllers/authorStoreOfflinePdf.controller.js', /req\.query\.delivery\s*===\s*'direct'/],
  },
  web: {
    sources: [
      ['PDF presigned download','src/utils/privatePdfDirectDownload.js',[/r2_presigned/,/credentials:\s*'omit'/,/searchParams\.set\('delivery',\s*'presigned'\)/]],
      ['Home cards','src/components/TopNovelSection.jsx',[/view=home_card/]],
      ['Completed cards','src/components/CompletedSection.jsx',[/view=home_card/]],
      ['My Stories summary','src/pages/Author/AuthorStoriesPage.jsx',[/\/api\/stories\/my\?view=summary/]],
      ['Dashboard summary','src/pages/Author/AuthorDashboardPage.jsx',[/\/api\/stories\/my\?view=summary/]],
      ['Search cards','src/pages/Search.jsx',[/view:\s*'search_card'/]],
    ],
    tests: ['src/tests/privatePdfDirectDownload.test.mjs'],
    legacy: ['src/utils/privatePdfDirectDownload.js', /searchParams\.set\('delivery',\s*'direct'\)/],
  },
  admin: {
    sources: [
      ['Combined export progress','src/pages/AdminResourceCostPage.jsx',[/advanceResourceCostExportTask\(previous,\s*patch\)/,/Overall export progress/,/await downloadSavedResourceCostReport/]],
      ['Progress helper','src/services/resourceCostExportProgress.js',[/resourceCostExportProgress/,/advanceResourceCostExportTask/]],
      ['Download size verification','src/services/resourceCostApi.js',[/blob\.size\s*!==\s*expected/,/downloadSavedResourceCostReport/]],
    ],
    tests: ['tests/resourceCostExportProgress.test.mjs'],
  },
}
