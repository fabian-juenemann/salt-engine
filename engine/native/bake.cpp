// Optional offline renderer. Compile with C++17 and the MIT TinyBVH headers.
// Produces a lattice of six cosine-weighted radiance estimates per sample.
// RGB = sqrt(indirect irradiance / (2*pi)), A = direct sky visibility.
#define NO_THREADED_BUILDS
#define NO_DOUBLE_PRECISION_SUPPORT
#define TINYBVH_IMPLEMENTATION
#include "tiny_bvh.h"
#include <cmath>
#include <array>
#include <iostream>
#include <fstream>
#include <algorithm>
#include <thread>
#include <atomic>
#include <vector>
#include <string>
#include <cstdint>
using V=tinybvh::bvhvec3;
using Q=tinybvh::bvhvec4;
using R=tinybvh::Ray;
using Accel=tinybvh::BVH;
static constexpr float eps=0.002f;
static float d(V a,V b){return a.x*b.x+a.y*b.y+a.z*b.z;}
static V cr(V a,V b){return V(a.y*b.z-a.z*b.y,a.z*b.x-a.x*b.z,a.x*b.y-a.y*b.x);}
static V norm(V v){return v*(1.0f/std::sqrt(std::max(1e-20f,d(v,v))));}
struct Seed {
  uint32_t s;
  float next(){s^=s<<13;s^=s>>17;s^=s<<5;return (s>>8)*(1.f/16777216.f);}
  V scatter(V n){
    const float a=6.283185307f*next(),b=2*next()-1,r=sqrtf(std::max(0.f,1-b*b));
    return norm(n+V(cosf(a)*r,b,sinf(a)*r));
  }
};
struct Face {V normal,albedo;};
struct Bake{
  Accel bvh;
  V sun,energy,sky;
  int depth=3;
  std::vector<Face> faces;
  V trace(V p,V dir,Seed& seed,float& open) const {
    V energyLeft(1),sum(0.f);
    for(int k=0;k<=depth;k++){
      R ray(p,dir);bvh.Intersect(ray);
      if(ray.hit.t>1.0e20f){
        if(!k)open+=1;
        else sum+=energyLeft*sky*(.18f+.82f*std::max(0.f,dir.y));
        break;
      }
      if(k==depth||ray.hit.prim>=faces.size())break;
      const Face& f=faces[ray.hit.prim];
      V n=d(f.normal,dir)<0?f.normal:f.normal*(-1.f);
      p+=dir*ray.hit.t+n*eps;energyLeft=energyLeft*f.albedo;
      float mu=d(n,sun);
      if(mu>0&&!bvh.IsOccluded(R(p,sun))) sum+=energyLeft*energy*mu;
      if(d(energyLeft,energyLeft)<.00025f)break;
      dir=seed.scatter(n);
    }
    return sum;
  }
};
static std::istream& readV(std::istream &in,V&v){return in>>v.x>>v.y>>v.z;}
int main(int argc,char**argv){
  if(argc<3){std::cerr<<"usage: bake scene.salt field.bin [samples=128] [bounces=3]\n";return 2;}
  std::ifstream in(argv[1]);std::string magic;int nx=0,ny=0,nz=0,n=0;
  V lo,hi;Bake b;
  in>>magic>>nx>>ny>>nz;readV(in,lo);readV(in,hi);readV(in,b.sun);readV(in,b.energy);readV(in,b.sky);in>>n;
  if(!in||magic!="SALT1"||nx<2||ny<2||nz<2||nx>256||ny>256||nz>256||nx*ny*nz>2000000||n<1||n>2500000||d(b.sun,b.sun)<.00001f||
     hi.x<=lo.x||hi.y<=lo.y||hi.z<=lo.z){std::cerr<<"Invalid SALT1 header\n";return 3;}
  const int samples=argc>3?std::clamp(atoi(argv[3]),1,8192):128;
  b.depth=argc>4?std::clamp(atoi(argv[4]),1,12):3;b.sun=norm(b.sun);
  std::vector<Q> verts;verts.reserve(n*3);
  for(int i=0;i<n;i++){
    V a,b1,c,r;readV(in,a);readV(in,b1);readV(in,c);readV(in,r);
    if(!in){std::cerr<<"Incomplete triangles\n";return 4;}
    V normal=cr(b1-a,c-a);if(d(normal,normal)<1e-12f)continue;
    verts.emplace_back(a,0.f);verts.emplace_back(b1,0.f);verts.emplace_back(c,0.f);
    b.faces.push_back({norm(normal),r});
  }
  if(b.faces.empty())return 5;
  b.bvh.Build(verts.data(),(unsigned)b.faces.size());
  const V axes[]={V(1,0,0),V(-1,0,0),V(0,1,0),V(0,-1,0),V(0,0,1),V(0,0,-1)};
  const int count=nx*ny*nz;
  std::vector<uint8_t> vox(count*6*4);
  std::atomic<int> next(0);
  auto work=[&](){
    for(;;){
      int row=next.fetch_add(1);if(row>=count*6)break;
      int i=row%count;
      const V p=lo+(hi-lo)*V(float(i%nx)/(nx-1),float((i/nx)%ny)/(ny-1),float(i/(nx*ny))/(nz-1));
      Seed se{(uint32_t(row)+111)*2654435761u};
      V sum(0.f);float o=0;const V axis=axes[row/count];
      for(int s=0;s<samples;s++){
        const V v=se.scatter(axis);sum+=b.trace(p,v,se,o);
      }
      for(int c=0;c<3;c++)vox[row*4+c]=uint8_t(255.f*sqrtf(std::clamp(sum[c]/(samples*2.f),0.f,1.f))+.5f);
      vox[row*4+3]=uint8_t(255*o/samples+.5f);
    }
  };
  std::vector<std::thread> threads;
  unsigned workers=std::min(8u,std::max(1u,std::thread::hardware_concurrency()/2));
  for(unsigned i=1;i<workers;i++)threads.emplace_back(work);work();for(auto& t:threads)t.join();
  std::ofstream out(argv[2],std::ios::binary);
  const uint32_t size[3]={(uint32_t)nx,(uint32_t)ny,(uint32_t)nz};
  const float bounds[]={lo.x,lo.y,lo.z,hi.x,hi.y,hi.z};
  out.write("SLT1",4);out.write((char*)size,sizeof(size));out.write((char*)bounds,sizeof(bounds));
  out.write((char*)vox.data(),vox.size());
  if(!out)return 6;
  std::cout<<b.faces.size()<<" triangles, "<<count<<" probes, "<<samples<<" samples per face, "<<b.depth<<" diffuse bounces, "<<vox.size()+40<<" bytes\n";
}
