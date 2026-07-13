import { createApp } from 'vue'
import { createRouter, createWebHistory } from 'vue-router'
import App from './App.vue'
import HomeView from './views/HomeView.vue'
import ListEditView from './views/ListEditView.vue'
import ShoppingView from './views/ShoppingView.vue'
import SectionsView from './views/SectionsView.vue'
import ProductsView from './views/ProductsView.vue'
import StoresView from './views/StoresView.vue'
import './style.css'

const router = createRouter({
  history: createWebHistory(),
  routes: [
    { path: '/', component: HomeView },
    { path: '/lists/:id', component: ListEditView },
    { path: '/lists/:id/courses', component: ShoppingView },
    { path: '/rayons', component: SectionsView },
    { path: '/produits', component: ProductsView },
    { path: '/magasins', component: StoresView }
  ]
})

createApp(App).use(router).mount('#app')
