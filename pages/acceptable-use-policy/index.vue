<template>
  <v-container fluid class="pt-5 px-5 px-md-16">
    <!-- toolbar -->
    <v-row class="py-3">
      <div
        class="px-5 d-flex justify-space-between flex-wrap"
        style="width: 100%"
      >
        <div>
          <h3
            class="text-h6 text-lg-h5 primaryText--text my-2 font-weight-bold"
          >
            {{ $t('aupPage.title') }}
          </h3>
        </div>

        <div class="d-flex align-center justify-center my-2">
          <v-btn
            color="success"
            class="text-capitalize text-caption text-sm-body-2 cursor-pointer"
            :large="$vuetify.breakpoint.mdAndUp"
            :small="$vuetify.breakpoint.smAndDown"
            :disabled="!viewerSource"
            @click="downloadPolicy"
          >
            <v-icon left>mdi-download</v-icon>
            {{ $t('aupPage.download') }}
          </v-btn>
        </div>
      </div>
    </v-row>

    <hr class="mt-3 mb-3" />

    <div v-if="loading" class="d-flex justify-center py-10">
      <v-progress-circular indeterminate size="60"></v-progress-circular>
    </div>

    <div v-else-if="failed" class="error--text px-3">
      <p class="mb-0 py-3 text-caption text-sm-body-2">
        {{ $t('aupPage.loadFailed') }}
      </p>
    </div>

    <v-row v-else-if="viewerSource">
      <v-col cols="12">
        <div class="w-full d-flex justify-center">
          <div class="px-3 pdf-container">
            <client-only>
              <PdfEmbed dir="ltr" :source="viewerSource"></PdfEmbed>
            </client-only>
          </div>
        </div>
      </v-col>
    </v-row>
  </v-container>
</template>

<script>
export default {
  data() {
    return {
      loading: true,
      failed: false,
      // Vue 2 does not deep-observe typed arrays, so the bytes stay plain.
      viewerSource: null,
    }
  },

  head() {
    return { title: this.$t('aupPage.title') }
  },

  async mounted() {
    // Non-data instance properties: not reactive.
    this.policyBytes = null
    this.objectUrl = null
    this.revokeTimer = null
    try {
      const bytes = await this.$store.dispatch('portal/getAcceptableUsePolicy')
      if (bytes && bytes.length) {
        this.policyBytes = bytes
        // pdf.js may detach the buffer it is given, so the viewer gets a copy.
        this.viewerSource = bytes.slice()
      } else {
        this.failed = true
      }
    } catch (error) {
      this.failed = true
    } finally {
      this.loading = false
    }
  },

  beforeDestroy() {
    this.revokeObjectUrl()
    this.policyBytes = null
    this.viewerSource = null
  },

  methods: {
    revokeObjectUrl() {
      if (this.revokeTimer) {
        clearTimeout(this.revokeTimer)
        this.revokeTimer = null
      }
      if (this.objectUrl) {
        URL.revokeObjectURL(this.objectUrl)
        this.objectUrl = null
      }
    },

    downloadPolicy() {
      if (!this.policyBytes) return
      this.revokeObjectUrl()
      const blob = new Blob([this.policyBytes], { type: 'application/pdf' })
      const url = URL.createObjectURL(blob)
      this.objectUrl = url
      const link = document.createElement('a')
      link.href = url
      link.download = 'Acceptable Use Policy.pdf'
      document.body.appendChild(link)
      link.click()
      document.body.removeChild(link)
      // Revoke after a delay: revoking immediately can cancel the download.
      this.revokeTimer = setTimeout(() => {
        this.revokeTimer = null
        if (this.objectUrl === url) this.objectUrl = null
        URL.revokeObjectURL(url)
      }, 1000)
    },
  },
}
</script>

<style scoped>
.pdf-container {
  position: relative;
  width: 900px;
  max-width: 100%;
  overflow: auto;
}

@media screen and (max-width: 900px) {
  .pdf-container {
    width: 100%;
  }
}
</style>
