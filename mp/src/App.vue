<script>
// 登录和分流都在启动页（pages/launch）里做，这里只放全局样式。
export default {}
</script>

<style>
/* 品牌色和 H5 商城一致（src/styles/global.css） */
page {
  --brand: #ee4180;
  --brand-2: #c72a68;
  --brand-tint: #ffeef4;
  --text-1: #323233;
  --text-2: #646566;
  --text-3: #969799;
  --line: #f0e6ec;
  --fill: #f7f2f5;
  background: #fbf4f8;
  color: var(--text-1);
  font-size: 28rpx;
  line-height: 1.6;
}
.card {
  margin: 24rpx;
  padding: 28rpx;
  border-radius: 24rpx;
  background: #fff;
}
.muted {
  color: var(--text-3);
  font-size: 24rpx;
}
.strong {
  font-weight: 600;
}
.row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16rpx;
}
.grow {
  flex: 1;
  min-width: 0;
}
.ellipsis {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

/* 按钮一律用 view 写，不用原生 button：两端样式一致，也没有原生按钮的默认边框和宽度。 */
.btn {
  box-sizing: border-box;
  padding: 0 32rpx;
  border-radius: 999rpx;
  background: var(--brand);
  color: #fff;
  font-size: 30rpx;
  line-height: 88rpx;
  text-align: center;
}
.btn.plain {
  background: #fff;
  color: var(--text-2);
  box-shadow: inset 0 0 0 2rpx var(--line);
}
.btn.danger {
  background: #fff;
  color: #d9363e;
  box-shadow: inset 0 0 0 2rpx #f5c6c9;
}
.btn.small {
  padding: 0 28rpx;
  font-size: 26rpx;
  line-height: 64rpx;
}
.btn.disabled {
  opacity: 0.45;
  pointer-events: none;
}
.btn-hover {
  opacity: 0.8;
}

.field {
  box-sizing: border-box;
  width: 100%;
  height: 88rpx;
  margin-bottom: 20rpx;
  padding: 0 28rpx;
  border-radius: 16rpx;
  background: var(--fill);
}
.area {
  box-sizing: border-box;
  width: 100%;
  height: 220rpx;
  padding: 20rpx 28rpx;
  border-radius: 16rpx;
  background: var(--fill);
  line-height: 1.6;
}

.tag {
  flex: none;
  padding: 2rpx 14rpx;
  border-radius: 8rpx;
  background: var(--brand-tint);
  color: var(--brand-2);
  font-size: 22rpx;
}
.tag.gray {
  background: var(--fill);
  color: var(--text-2);
}
.tag.green {
  background: #e8f8ef;
  color: #07a35a;
}

/* 提示条 */
.note {
  margin-top: 12rpx;
  padding: 12rpx 16rpx;
  border-radius: 12rpx;
  background: #eef5ff;
  color: #1d5fbf;
  font-size: 24rpx;
}
.note.warn {
  background: #fff6e6;
  color: #a86200;
}
.note.bad {
  background: #fff0f0;
  color: #c9302c;
}
.note.pink {
  background: var(--brand-tint);
  color: var(--brand-2);
}

/* 「标签  内容」一行 */
.kv {
  display: flex;
  gap: 20rpx;
  padding: 10rpx 0;
}
.kv .k {
  flex: none;
  width: 180rpx;
  color: var(--text-3);
}
.kv .v {
  flex: 1;
  min-width: 0;
  word-break: break-all;
}
.link {
  flex: none;
  color: var(--brand);
}

.title {
  font-size: 30rpx;
  font-weight: 600;
}
/* 「本人收入 ¥12.00」 */
.income {
  flex: none;
  color: var(--brand-2);
  font-weight: 600;
}
.income .muted {
  margin-right: 10rpx;
  font-weight: 400;
}
.empty {
  padding: 120rpx 48rpx;
  color: var(--text-3);
  font-size: 26rpx;
  text-align: center;
}

/* 分栏 */
.tabs {
  display: flex;
  padding: 0 24rpx;
}
.tabs .tab {
  padding: 12rpx 20rpx;
  color: var(--text-2);
  white-space: nowrap;
}
/* 分栏多时平分整行 */
.tabs.even .tab {
  flex: 1;
  padding: 12rpx 0;
  font-size: 26rpx;
  text-align: center;
}
.tabs .tab.active {
  color: var(--brand);
  font-weight: 600;
}
.tabs .count {
  margin-left: 6rpx;
  padding: 0 10rpx;
  border-radius: 999rpx;
  background: var(--brand-tint);
  color: var(--brand-2);
  font-size: 22rpx;
}

/* 贴在页面底部的操作栏；页面内容用 .above-bar 留出位置 */
.bar {
  position: fixed;
  right: 0;
  bottom: 0;
  left: 0;
  z-index: 10;
  display: flex;
  gap: 20rpx;
  padding: 20rpx 24rpx;
  padding-bottom: calc(20rpx + env(safe-area-inset-bottom));
  background: #fff;
  box-shadow: 0 -2rpx 12rpx rgba(0, 0, 0, 0.04);
}
.above-bar {
  padding-bottom: calc(160rpx + env(safe-area-inset-bottom));
}

.avatar {
  flex: none;
  width: 88rpx;
  height: 88rpx;
  border-radius: 24rpx;
  background: var(--brand-tint);
  color: var(--brand-2);
  font-size: 36rpx;
  font-weight: 600;
  line-height: 88rpx;
  text-align: center;
  overflow: hidden;
}
.avatar image {
  display: block;
  width: 100%;
  height: 100%;
}
</style>
