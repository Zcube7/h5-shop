<script setup>
import { computed, ref, watch } from 'vue'
import { avatarSources } from '@/utils/kookAvatar'

const props = defineProps({
  id: { type: String, default: '' },
  name: { type: String, default: '' },
  avatar: { type: String, default: '' },
  kookAvatar: { type: String, default: '' },
})

const label = computed(() => props.name ? props.name + '的头像' : '打手头像')
const sources = computed(() => avatarSources(props.avatar, props.kookAvatar))
const image = ref(null)
const attempt = ref(0)
const src = computed(() => sources.value[attempt.value])
watch(sources, () => { attempt.value = 0 })
function fallback(event) {
  if (event.currentTarget === image.value) attempt.value++
}

// 背景、轮廓、瞳色和歪头角度。按员工 ID 选造型，改昵称不影响头像。
const portraits = {
  s4: { sky: '#aba0fa', ink: '#292347', iris: '#73e6e1', tilt: -4 },
  s5: { sky: '#ffce72', ink: '#592e28', iris: '#c97535', tilt: 5 },
  s6: { sky: '#ffb8d5', ink: '#603e62', iris: '#c696f4', tilt: -5 },
  s7: { sky: '#77d7c7', ink: '#213b49', iris: '#73c8bb', tilt: 3 },
  s8: { sky: '#c4df80', ink: '#613828', iris: '#dd975c', tilt: -3 },
  s9: { sky: '#82ccff', ink: '#203762', iris: '#70beff', tilt: 5 },
}
const bear = { sky: '#ebc39c', ink: '#623e36', iris: '#eeb077', tilt: 0 }
const portrait = computed(() => Object.hasOwn(portraits, props.id) ? portraits[props.id] : bear)
</script>

<template>
  <img
    v-if="src"
    :key="src"
    ref="image"
    class="booster-avatar"
    :src="src"
    referrerpolicy="no-referrer"
    :alt="label"
    @error="fallback"
  />
  <svg
    v-else
    class="booster-avatar"
    viewBox="0 0 112 112"
    preserveAspectRatio="xMidYMid slice"
    role="img"
    :aria-label="label"
  >
    <rect width="112" height="112" :fill="portrait.sky" />
    <path d="M0 0h112v39Q47 24 0 78Z" fill="#fff" opacity=".2" />
    <circle cx="55" cy="72" r="47" fill="#fff" opacity=".28" />
    <g fill="#fff" opacity=".85">
      <path d="M98 8q0 7 6 8-6 1-6 8-1-7-7-8 6-1 7-8M9 69q0 6 5 7-5 1-5 7-1-6-6-7 5-1 6-7" />
      <circle cx="87" cy="9" r="2" />
      <circle cx="10" cy="52" r="2.5" />
      <circle cx="102" cy="88" r="3" />
    </g>

    <g :stroke="portrait.ink" stroke-width="2.6" stroke-linejoin="round" stroke-linecap="round" :transform="`rotate(${portrait.tilt} 56 68)`">
      <!-- 夜神 · 戴耳机的黑猫 -->
      <g v-if="id === 's4'">
        <path fill="#7465df" d="M21 121q1-30 35-30t35 30" />
        <path fill="#8875f6" d="M11 63Q8 15 56 15t45 48h-8Q94 23 56 23T19 63Z" />
        <path fill="#48416b" d="M16 57Q11 36 17 21q9 1 26 13 13-3 26 0 17-12 26-13 6 15 1 36l2 18-5-1 4 8-7 1q-8 18-34 18T22 83l-7-1 4-8-5 1Z" />
        <g v-for="side in [-1, 1]" :key="side" :transform="`translate(56 0) scale(${side} 1)`">
          <path fill="#f5a0bb" stroke="none" d="M20 37q9-7 15-8 2 6 1 18Z" />
          <path fill="#383157" stroke="none" d="M8 65Q17 48 33 50q8 22 4 28-9 20-37 21V78Z" />
          <rect x="35" y="50" width="15" height="31" rx="7" fill="#8379ef" />
          <path d="M44 57v12" stroke="#affeff" stroke-width="3.5" />
          <path d="M15 53l9-3" stroke="#c1b2f7" />
        </g>
        <path fill="#ffe18c" stroke="none" d="M60 36a7 7 0 1 0 5 10 8 8 0 0 1-5-10" />
        <path d="M98 78q-1 14-24 15" fill="none" stroke-width="4" />
        <rect x="66" y="89" width="13" height="8" rx="4" fill="#a99afb" />
        <circle cx="56" cy="105" r="5" fill="#ffe18c" stroke-width="2" />
      </g>

      <!-- 阿强 · 棒球帽柴犬 -->
      <g v-else-if="id === 's5'">
        <path fill="#377c89" d="M21 121q3-30 35-30t35 30" />
        <path fill="#ed9645" d="M17 53Q10 35 15 25q8-2 27 12h28q19-14 27-12 5 10-2 28 10 13 6 27-8 21-45 21T11 80Q7 66 17 53Z" />
        <path fill="#fff2d6" stroke="none" d="M12 70q15-6 28 1 15-24 32 0 13-7 28-1 1 29-44 29T12 70" />
        <path fill="#ffbab0" stroke="none" d="M20 46l-1-15 15 10Zm72 0 1-15-15 10Z" />
        <g transform="rotate(-16 54 34)">
          <ellipse cx="56" cy="12" rx="5" ry="3" fill="#ffcc55" />
          <path fill="#ef5752" d="M26 38q2-26 30-25 25 1 28 27Z" />
          <path d="M55 15Q42 19 43 36" fill="none" stroke="#ff9f83" />
          <path fill="#ff7063" d="M25 37q31-7 58 1 9 4 7 8-9 3-38-2-19-3-27-7Z" />
          <path fill="#ffe87f" stroke="none" d="m62 18 2 5 6 1-4 4 1 5-5-3-5 3 1-5-4-4 6-1Z" />
        </g>
        <path fill="#ff858d" d="M50 86q0 9 6 9t6-9Z" />
      </g>

      <!-- 凉月 · 蝴蝶结垂耳兔 -->
      <g v-else-if="id === 's6'">
        <path fill="#ac90de" d="M22 121q0-30 34-30t34 30" />
        <path fill="#fff9fe" d="M28 44Q3 14 27 18q12 1 21 21l15-2Q67 5 82 6q15 2 2 38Z" />
        <path d="M27 27q6 4 11 14m41-25q-5 7-6 21" stroke="#ffb1c4" stroke-width="7" />
        <path fill="#fffafd" d="M15 70q0-33 37-34l-5-5q9-2 16 5 33 1 34 34 6 31-41 31T15 70Z" />
        <path fill="#ff80a2" d="M80 35q-13-16-16-7-5 17 13 12 8 18 16 4 5-9-13-9Z" />
        <circle cx="79" cy="37" r="5" fill="#ffe397" />
        <path d="m29 62-4-3m58 3 4-3" />
        <path d="m52 99 4 8 4-8" fill="#ffdb8b" />
      </g>

      <!-- 北辰 · 星标针织帽熊猫 -->
      <g v-else-if="id === 's7'">
        <path fill="#347871" d="M19 121q5-30 37-30t37 30" />
        <circle cx="23" cy="40" r="15" fill="#344358" />
        <circle cx="89" cy="40" r="15" fill="#344358" />
        <path fill="#fffbef" d="M13 72C13 24 99 24 99 72q0 29-43 29T13 72Z" />
        <ellipse cx="36" cy="68" rx="14" ry="16" fill="#37445b" transform="rotate(27 36 68)" />
        <ellipse cx="76" cy="68" rx="14" ry="16" fill="#37445b" transform="rotate(-27 76 68)" />
        <circle cx="60" cy="14" r="9" fill="#ffdc74" />
        <path fill="#4eb4ac" d="M19 44q2-25 37-26t37 26Z" />
        <path d="M39 25q-5 4-6 14m16-17-2 15m11-15v15m10-14 2 14" fill="none" stroke="#8ae6d1" />
        <path fill="#68cfc2" d="M16 41q40-12 80 0l-2 13q-38-10-76 0Z" />
        <path fill="#ffdb5f" stroke-width="2" d="m76 30 3 7 8 1-6 6 1 8-7-4-7 3 2-8-5-6 8-1Z" />
      </g>

      <!-- 小鹿 · 花饰梅花鹿 -->
      <g v-else-if="id === 's8'">
        <path fill="#548660" d="M18 121q0-30 38-30t38 30" />
        <g v-for="side in [-1, 1]" :key="side" :transform="`translate(56 0) scale(${side} 1)`">
          <path fill="#9e6743" d="M13 38q11-8 10-23 3-8 7-2v10l7-3q7 0 4 6l-13 6-6 10Z" />
          <path fill="#da8c4b" d="M28 45q11-10 24-8-1 22-21 23Z" />
          <path fill="#ffbaa4" stroke="none" d="M30 49q6-6 16-7-4 11-14 12Z" />
        </g>
        <path fill="#eaa867" d="M18 62Q23 33 56 33t38 29q15 36-38 39T18 62Z" />
        <path fill="#fff0cb" stroke="none" d="M18 71q10-2 25 6 13-13 26 0 15-8 25-6 1 28-38 28T18 71Z" />
        <g fill="#fff3d4" stroke="none">
          <ellipse cx="56" cy="44" rx="3" ry="5" />
          <ellipse cx="46" cy="49" rx="3" ry="4" />
          <ellipse cx="66" cy="49" rx="3" ry="4" />
        </g>
        <path fill="#fff8df" stroke-width="2" d="M83 32q6-8 10 0 2 4-4 7 3 10-7 8-8 6-9-4-9-5-1-10 2-10 11-1Z" />
        <circle cx="82" cy="39" r="4" stroke="none" fill="#ffae2f" />
        <path d="m29 62-4-4m58 4 4-4" />
      </g>

      <!-- 千帆 · 水手企鹅 -->
      <g v-else-if="id === 's9'">
        <path fill="#365788" d="M17 120V68Q13 28 56 27t39 41v52" />
        <path fill="#fffbee" d="M56 54Q34 34 23 57 4 99 56 101t33-44Q78 34 56 54Z" />
        <g transform="rotate(9 58 27)">
          <path fill="#f7fbff" d="M26 37Q5 21 35 14q21-7 42 0 30 7 9 23Z" />
          <path fill="#487cba" d="M25 33q31-8 62 0l-2 11q-29-8-58 0Z" />
          <circle cx="56" cy="30" r="10" fill="#294b85" />
          <path d="M56 24v11m-5-5q1 5 5 5t5-5m-8-3h6" fill="none" stroke="#ffdc69" stroke-width="2" />
        </g>
        <path fill="#f86e56" d="M19 92q36 14 73 0l-5 11-17 4 5 10H55l-4-10-27-4Z" />
      </g>

      <g v-else fill="#bc8963">
        <circle cx="25" cy="39" r="16" />
        <circle cx="87" cy="39" r="16" />
        <path d="M22 119V94Q-3 43 56 34q59 9 34 60v25" />
        <ellipse cx="56" cy="81" rx="18" ry="14" fill="#ffe7c1" stroke="none" />
      </g>

      <!-- 双眼共用同一套高光，光源在左上方。 -->
      <g v-for="x in [38, 74]" :key="x" stroke="none">
        <ellipse :cx="x === 38 ? 29 : 83" cy="80" rx="7" ry="3.5" fill="#fc8697" opacity=".72" />
        <path v-if="id === 's5' && x === 74" d="M68 69q4-6 12-3" :stroke="portrait.ink" stroke-width="4" fill="none" />
        <g v-else :transform="`translate(${x} 67)`">
          <ellipse rx="8" ry="9.5" fill="#211e35" />
          <ellipse cy="5" rx="5" ry="3" :fill="portrait.iris" />
          <circle cx="-2.5" cy="-3.5" r="3" fill="white" />
          <circle cx="3" r="1.4" fill="white" />
        </g>
      </g>
      <path v-if="id === 's9'" fill="#ffc651" d="M46 78q10-11 20 0-10 14-20 0Z" />
      <g v-else>
        <path d="M48 84q4 5 8-2 4 7 8 2M56 82v-3" fill="none" :stroke="id === 's4' ? '#d8c9fc' : portrait.ink" />
        <path d="M51 76q5-3 10 0-5 8-10 0Z" :fill="id === 's4' || id === 's6' ? '#ffa7b3' : portrait.ink" stroke-width="1.8" />
      </g>
    </g>
  </svg>
</template>

<style scoped>
.booster-avatar {
  display: block;
  min-width: 0;
  min-height: 0;
  width: 100%;
  height: 100%;
  aspect-ratio: 1;
  object-fit: cover;
}
</style>
