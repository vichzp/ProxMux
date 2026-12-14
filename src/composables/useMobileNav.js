import { ref } from 'vue'

// Shared open state of the slide-over sidebar used below the md breakpoint (768 px)
const navOpen = ref(false)

export function useMobileNav() {
  return {
    navOpen,
    openNav: () => (navOpen.value = true),
    closeNav: () => (navOpen.value = false)
  }
}
