import { createRouter, createWebHashHistory } from 'vue-router';
import { storedToken } from './api/client';

export const router = createRouter({
  history: createWebHashHistory(),
  routes: [
    { path: '/login', name: 'login', component: () => import('./views/Login.vue') },
    { path: '/', name: 'dashboard', component: () => import('./views/Dashboard.vue') },
    { path: '/inventory', name: 'inventory', component: () => import('./views/Inventory.vue') },
    { path: '/builds', name: 'builds', component: () => import('./views/Builds.vue') },
    { path: '/builds/:id(\\d+)', name: 'build', component: () => import('./views/BuildDetail.vue'), props: true },
    { path: '/purchases', name: 'purchases', component: () => import('./views/Purchases.vue') },
    { path: '/purchases/:id(\\d+)', name: 'purchase', component: () => import('./views/PurchaseDetail.vue'), props: true },
    { path: '/marketplace', name: 'marketplace', component: () => import('./views/Marketplace.vue') },
    { path: '/marketplace/:id(\\d+)', name: 'listing', component: () => import('./views/ListingDetail.vue'), props: true },
    { path: '/prices', name: 'prices', component: () => import('./views/Prices.vue') },
    { path: '/sales', name: 'sales', component: () => import('./views/Sales.vue') },
    { path: '/sales/:id(\\d+)', name: 'sale', component: () => import('./views/SaleDetail.vue'), props: true },
    { path: '/:pathMatch(.*)*', redirect: '/' },
  ],
});

router.beforeEach((to) => {
  if (to.name !== 'login' && !storedToken()) return { name: 'login' };
  if (to.name === 'login' && storedToken()) return { name: 'dashboard' };
});
